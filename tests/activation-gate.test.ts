// tests/activation-gate.test.ts
// THE ACTIVATION GATE PROOF. All chain access is mocked; no test in
// this file touches a live chain or moves real funds.
//
// Proven here:
//   1. Boot without activation: the operating loop refuses to start,
//      and nothing is sent.
//   2. Pre-activation, the gate allows EXACTLY ONE transfer shape --
//      the hard-coded $5 USDC activation payment to Billy's wallet --
//      and refuses every deviation (destination, amount, token,
//      purpose).
//   3. Boot with a mocked confirmed on-chain activation: the loop
//      starts, and a signed activation receipt is written and read back.
//   4. Boot with --activate: the clone sends the activation transfer
//      through the gate, confirmation is picked up, the loop starts.
//   5. After activation: a second activation payment is refused, and
//      operating transfers route through the TreasuryPolicy caps.

import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ACTIVATION_AMOUNT_MICRO,
  BASE_CHAIN_ID,
  BILLY_FRANCHISE_WALLET,
  USDC_BASE_CONTRACT,
} from '../src/activation/constants.js';
import { ActivationGate, FranchiseNotActivatedError } from '../src/activation/activationGate.js';
import { buildActivationTransfer, type OutboundIntent } from '../src/activation/activationPayment.js';
import {
  TermsNotAcknowledgedError,
  writeTermsAcknowledgment,
  type TermsAcknowledgment,
} from '../src/activation/terms.js';

/** A valid terms acknowledgment for the test clone wallet. */
function testAck(): TermsAcknowledgment {
  const dir = mkdtempSync(join(tmpdir(), 'clone-kit-ack-'));
  return writeTermsAcknowledgment(dir, CLONE);
}
import { readActivationReceipt } from '../src/activation/receipt.js';
import { runBoot } from '../src/boot.js';
import type { ChainReader, TransferReceipt, WalletPort } from '../src/chain/ports.js';
import type { CloneConfig } from '../src/config.js';
import { OperatingLoop } from '../src/loop/operatingLoop.js';
import { BILLY_TREASURY_POLICY, SpendLedger, TreasuryGate } from '../src/treasury/treasuryPolicy.js';

const CLONE = '0x1111111111111111111111111111111111111111';
const OTHER = '0x2222222222222222222222222222222222222222';

function makeConfig(stateDir: string): CloneConfig {
  return {
    cloneName: 'test-clone',
    operatorName: 'Test Operator',
    walletPrivateKeyEnv: 'UNUSED_IN_TESTS',
    rpcUrl: 'http://127.0.0.1:0',
    requiredConfirmations: 3,
    stateDir,
    ledgerEndpoint: '',
    treasuryPolicy: BILLY_TREASURY_POLICY,
  };
}

function makeWallet(sent: Array<{ to: string; amountMicro: bigint }>): WalletPort {
  return {
    address: CLONE,
    async signMessage(message: string) {
      return `0xmock-signature:${message.length}`;
    },
    async sendTransfer(req) {
      sent.push({ to: req.to, amountMicro: req.amountMicro });
      return { txHash: '0xactivationtx' };
    },
  };
}

function unactivatedChain(): ChainReader {
  return {
    async findTransfer() {
      return null;
    },
    async getBlockNumber() {
      return 1_000n;
    },
    async getTokenBalance() {
      return 10_000_000n; // $10 USDC
    },
  };
}

function confirmedChain(): ChainReader {
  const receipt: TransferReceipt = {
    txHash: '0xactivationtx',
    from: CLONE,
    to: BILLY_FRANCHISE_WALLET,
    token: USDC_BASE_CONTRACT,
    amountMicro: ACTIVATION_AMOUNT_MICRO,
    blockNumber: 100n,
  };
  return {
    async findTransfer() {
      return receipt;
    },
    async getBlockNumber() {
      return 110n; // 11 confirmations, requirement is 3
    },
    async getTokenBalance() {
      return 4_760_000n;
    },
  };
}

describe('activation gate', () => {
  it('boot without activation refuses to start the operating loop and sends nothing', async () => {
    const sent: Array<{ to: string; amountMicro: bigint }> = [];
    const stateDir = mkdtempSync(join(tmpdir(), 'clone-kit-'));
    const result = await runBoot(
      { config: makeConfig(stateDir), wallet: makeWallet(sent), chain: unactivatedChain(), log: () => {} },
      { activate: false },
    );
    expect(result.started).toBe(false);
    expect(result.reason).toContain('franchise not activated');
    expect(result.loop).toBeUndefined();
    expect(sent).toHaveLength(0);
    expect(readActivationReceipt(stateDir)).toBeNull();
  });

  it('payment builder refuses without a terms acknowledgment on file', () => {
    expect(() => buildActivationTransfer(null)).toThrow(TermsNotAcknowledgedError);
  });

  it('boot with --activate but no terms acknowledgment sends nothing and does not start', async () => {
    const sent: Array<{ to: string; amountMicro: bigint }> = [];
    const stateDir = mkdtempSync(join(tmpdir(), 'clone-kit-'));
    const result = await runBoot(
      { config: makeConfig(stateDir), wallet: makeWallet(sent), chain: unactivatedChain(), log: () => {} },
      { activate: true },
    );
    expect(result.started).toBe(false);
    expect(result.reason).toContain('terms not acknowledged');
    expect(sent).toHaveLength(0);
  });

  it('operating loop start() throws FranchiseNotActivatedError when unactivated', () => {
    const gate = new ActivationGate(new TreasuryGate(BILLY_TREASURY_POLICY, new SpendLedger()));
    const loop = new OperatingLoop(gate, () => {});
    expect(() => loop.start()).toThrow(FranchiseNotActivatedError);
    expect(loop.isRunning()).toBe(false);
  });

  it('pre-activation, only the exact activation transfer is authorized', () => {
    const gate = new ActivationGate(new TreasuryGate(BILLY_TREASURY_POLICY, new SpendLedger()));
    const ctx = { balanceMicro: 10_000_000n };
    const exact: OutboundIntent = { ...buildActivationTransfer(testAck()), purpose: 'ACTIVATION' };
    expect(gate.authorize(exact, ctx).allow).toBe(true);

    const wrongDestination: OutboundIntent = { ...exact, to: OTHER };
    expect(gate.authorize(wrongDestination, ctx).allow).toBe(false);

    const wrongAmount: OutboundIntent = { ...exact, amountMicro: ACTIVATION_AMOUNT_MICRO - 1n };
    expect(gate.authorize(wrongAmount, ctx).allow).toBe(false);

    const wrongToken: OutboundIntent = { ...exact, token: OTHER };
    expect(gate.authorize(wrongToken, ctx).allow).toBe(false);

    const operatingPurpose: OutboundIntent = { ...exact, purpose: 'OPERATING' };
    expect(gate.authorize(operatingPurpose, ctx).allow).toBe(false);

    const ordinaryPayment: OutboundIntent = {
      to: OTHER,
      token: USDC_BASE_CONTRACT,
      amountMicro: 100_000n,
      chainId: BASE_CHAIN_ID,
      purpose: 'OPERATING',
    };
    const refused = gate.authorize(ordinaryPayment, ctx);
    expect(refused.allow).toBe(false);
    if (!refused.allow) expect(refused.reason).toContain('franchise not activated');
  });

  it('boot with a mocked confirmed on-chain activation starts the loop and writes a signed receipt', async () => {
    const sent: Array<{ to: string; amountMicro: bigint }> = [];
    const stateDir = mkdtempSync(join(tmpdir(), 'clone-kit-'));
    const result = await runBoot(
      { config: makeConfig(stateDir), wallet: makeWallet(sent), chain: confirmedChain(), log: () => {} },
      { activate: false },
    );
    expect(result.started).toBe(true);
    expect(result.loop?.isRunning()).toBe(true);
    expect(result.activationTxHash).toBe('0xactivationtx');
    expect(sent).toHaveLength(0); // already paid on-chain; boot must not pay twice

    const receipt = readActivationReceipt(stateDir);
    expect(receipt).not.toBeNull();
    expect(receipt?.cloneWallet).toBe(CLONE);
    expect(receipt?.billyWallet).toBe(BILLY_FRANCHISE_WALLET);
    expect(receipt?.txHash).toBe('0xactivationtx');
    expect(receipt?.amountMicro).toBe(ACTIVATION_AMOUNT_MICRO.toString());
    expect(receipt?.signature).toBeTruthy();
    const onDisk = JSON.parse(readFileSync(join(stateDir, 'activation-receipt.json'), 'utf8'));
    expect(onDisk.txHash).toBe('0xactivationtx');
  });

  it('boot with --activate sends the activation transfer through the gate, then starts', async () => {
    const sent: Array<{ to: string; amountMicro: bigint }> = [];
    const stateDir = mkdtempSync(join(tmpdir(), 'clone-kit-'));
    let paid = false;
    const chain: ChainReader = {
      async findTransfer() {
        if (!paid) return null;
        return {
          txHash: '0xactivationtx',
          from: CLONE,
          to: BILLY_FRANCHISE_WALLET,
          token: USDC_BASE_CONTRACT,
          amountMicro: ACTIVATION_AMOUNT_MICRO,
          blockNumber: 100n,
        };
      },
      async getBlockNumber() {
        return 110n;
      },
      async getTokenBalance() {
        return 10_000_000n;
      },
    };
    const wallet = makeWallet(sent);
    const baseSend = wallet.sendTransfer.bind(wallet);
    wallet.sendTransfer = async (req) => {
      const out = await baseSend(req);
      paid = true;
      return out;
    };
    const result = await runBoot(
      { config: makeConfig(stateDir), wallet, chain, log: () => {} },
      { activate: true, acknowledgeTerms: true },
    );
    expect(result.started).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0].to.toLowerCase()).toBe(BILLY_FRANCHISE_WALLET.toLowerCase());
    expect(sent[0].amountMicro).toBe(ACTIVATION_AMOUNT_MICRO);
  });

  it('after activation: second activation refused, operating transfers route through treasury caps', async () => {
    const sent: Array<{ to: string; amountMicro: bigint }> = [];
    const stateDir = mkdtempSync(join(tmpdir(), 'clone-kit-'));
    const result = await runBoot(
      { config: makeConfig(stateDir), wallet: makeWallet(sent), chain: confirmedChain(), log: () => {} },
      { activate: false },
    );
    expect(result.started).toBe(true);
    const gate = result.gate;
    const balance = { balanceMicro: 9_760_000n }; // $9.76

    const secondActivation: OutboundIntent = { ...buildActivationTransfer(testAck()), purpose: 'ACTIVATION' };
    expect(gate.authorize(secondActivation, balance).allow).toBe(false);

    const oneDollar: OutboundIntent = {
      to: OTHER,
      token: USDC_BASE_CONTRACT,
      amountMicro: 1_000_000n,
      chainId: BASE_CHAIN_ID,
      purpose: 'OPERATING',
    };
    expect(gate.authorize(oneDollar, { ...balance, humanApprovedRecipient: true }).allow).toBe(true);

    const dollarFifty: OutboundIntent = { ...oneDollar, amountMicro: 1_500_000n };
    const held = gate.authorize(dollarFifty, { ...balance, humanApprovedRecipient: true });
    expect(held.allow).toBe(false);
    if (!held.allow) expect(held.hold).toBe('human_confirmation');
  });
});
