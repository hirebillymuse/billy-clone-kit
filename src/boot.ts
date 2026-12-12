// boot.ts
// The clone boot sequence. Order matters, and the order is:
//
//   1. Load the activation receipt from local state. A valid receipt
//      for THIS clone's wallet activates the gate immediately.
//   2. No receipt? Read the chain. If a confirmed activation payment
//      from this wallet to Billy's wallet exists, build and store the
//      signed receipt from the chain read and activate. (The payment
//      is the fact; the file is only its cache.)
//   3. Still not activated, and --activate was passed? Build the ONE
//      permitted transfer (hard-coded destination and amount), pass it
//      through the activation gate, sign and send it, then re-check
//      confirmation. If it has not confirmed yet, the boot ends NOT
//      STARTED -- a later boot picks the payment up at step 2.
//   4. Still not activated? Boot ends NOT STARTED. Nothing else runs:
//      no job loop, no sends, no other payments. This is the same
//      fail-closed posture as Billy's payment gate: before the policy
//      layer says yes, the answer is no.
//   5. Activated? Construct the operating loop and start it. The loop
//      itself re-asserts the gate before its first tick.

import { ActivationGate } from './activation/activationGate.js';
import { buildActivationTransfer, type OutboundIntent } from './activation/activationPayment.js';
import { checkActivationConfirmation } from './activation/confirmation.js';
import {
  buildActivationReceipt,
  readActivationReceipt,
  writeActivationReceipt,
} from './activation/receipt.js';
import { USDC_BASE_CONTRACT } from './activation/constants.js';
import {
  FRANCHISE_TERMS_TEXT,
  readTermsAcknowledgment,
  requireTermsAcknowledgment,
  writeTermsAcknowledgment,
} from './activation/terms.js';
import type { ChainReader, WalletPort } from './chain/ports.js';
import type { CloneConfig } from './config.js';
import { OperatingLoop } from './loop/operatingLoop.js';
import { SpendLedger, TreasuryGate } from './treasury/treasuryPolicy.js';

export interface BootDeps {
  config: CloneConfig;
  wallet: WalletPort;
  chain: ChainReader;
  log?: (msg: string) => void;
}

export interface BootResult {
  started: boolean;
  reason?: string;
  activationTxHash?: string;
  loop?: OperatingLoop;
  gate: ActivationGate;
}

export async function runBoot(
  deps: BootDeps,
  opts: { activate: boolean; acknowledgeTerms?: boolean },
): Promise<BootResult> {
  const { config, wallet, chain } = deps;
  const log = deps.log ?? ((m: string) => console.log(m));

  const treasury = new TreasuryGate(config.treasuryPolicy, new SpendLedger());
  const gate = new ActivationGate(treasury);

  // Step 1: local receipt.
  const existing = readActivationReceipt(config.stateDir);
  if (existing && existing.cloneWallet.toLowerCase() === wallet.address.toLowerCase()) {
    gate.markActivated(existing);
    log(`[boot] activation receipt found (tx ${existing.txHash})`);
  }

  // Step 2: chain re-derivation.
  if (!gate.activated) {
    const conf = await checkActivationConfirmation(chain, wallet.address, config.requiredConfirmations);
    if (conf.confirmed && conf.receipt) {
      const receipt = await buildActivationReceipt(conf.receipt, wallet.signMessage);
      writeActivationReceipt(config.stateDir, receipt);
      gate.markActivated(receipt);
      log(`[boot] activation confirmed on-chain (tx ${receipt.txHash}, ${conf.confirmations} confirmations)`);
    }
  }

  // Step 2b: franchise terms. Displayed in full on any boot that may
  // need them; an explicit acknowledgment is recorded in local state
  // only when the operator passes it, and the registration payment
  // cannot be built without one (the builder itself refuses).
  let ack = readTermsAcknowledgment(config.stateDir);
  if (!gate.activated) {
    if (!ack && opts.acknowledgeTerms) {
      ack = writeTermsAcknowledgment(config.stateDir, wallet.address);
      log('[boot] franchise terms acknowledged and recorded in local state');
    }
    if (!ack) {
      log('[boot] franchise terms (acknowledgment required before registration):\n' + FRANCHISE_TERMS_TEXT);
      // ONE funding screen: the clone's own wallet address and the
      // exact registration instruction, together, so funding is a
      // single step with nothing to look up.
      log(
        `[boot] fund this clone: send at least $5 USDC on Base (plus a little ETH for gas) ` +
          `to this clone's wallet ${wallet.address}, then re-run with --acknowledge-terms --activate. ` +
          `Registration is the $5 payment confirming on-chain -- no signup, no approval wait.`,
      );
    } else {
      log(`[boot] franchise terms acknowledgment on file (wallet ${ack.cloneWallet}, ${ack.acknowledgedAt})`);
    }
  }

  // Step 3: send the activation payment, if asked and able.
  if (!gate.activated && opts.activate) {
    if (!ack) {
      return {
        started: false,
        reason:
          'franchise terms not acknowledged: the terms were displayed above; ' +
          're-run with --acknowledge-terms to record acknowledgment, then --activate. ' +
          'The registration payment was not built and nothing was sent.',
        gate,
      };
    }
    const transfer = buildActivationTransfer(requireTermsAcknowledgment(ack, wallet.address));
    const intent: OutboundIntent = { ...transfer, purpose: 'ACTIVATION' };
    const balanceMicro = await chain.getTokenBalance({
      address: wallet.address,
      token: USDC_BASE_CONTRACT,
    });
    const decision = gate.authorize(intent, { balanceMicro });
    if (!decision.allow) {
      return { started: false, reason: `activation transfer refused by gate: ${decision.reason}`, gate };
    }
    const { txHash } = await wallet.sendTransfer(transfer);
    log(`[boot] activation payment sent (tx ${txHash}); checking confirmation`);
    const conf = await checkActivationConfirmation(chain, wallet.address, config.requiredConfirmations);
    if (conf.confirmed && conf.receipt) {
      const receipt = await buildActivationReceipt(conf.receipt, wallet.signMessage);
      writeActivationReceipt(config.stateDir, receipt);
      gate.markActivated(receipt);
      log(`[boot] activation confirmed on-chain (tx ${receipt.txHash}, ${conf.confirmations} confirmations)`);
    } else {
      return {
        started: false,
        reason:
          `activation payment sent (tx ${txHash}) but not yet confirmed at ` +
          `${config.requiredConfirmations} confirmations; re-run boot to pick it up`,
        activationTxHash: txHash,
        gate,
      };
    }
  }

  // Step 4: fail closed.
  if (!gate.activated) {
    return {
      started: false,
      reason:
        'franchise not activated: no confirmed $5 USDC activation payment to ' +
        'Billy Muse\'s wallet found for this clone wallet. Re-run with ' +
        '--activate to send it. Nothing was started.',
      gate,
    };
  }

  // Step 5: start the loop (it re-asserts the gate itself).
  const loop = new OperatingLoop(gate, log);
  loop.start();
  return { started: true, loop, gate, activationTxHash: gate.activationReceipt?.txHash };
}
