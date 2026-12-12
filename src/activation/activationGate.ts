// activation/activationGate.ts
// THE ACTIVATION GATE -- the franchise's core enforcement, built the
// same way Billy's credit-topup patch was enforced on Billy himself:
// at the signing/policy layer, as a single choke point every outbound
// transfer must pass, deny-by-default. It is NOT a prompt instruction,
// NOT a config flag, and NOT something the agent loop can talk its way
// around: the loop never starts, and no signature is ever produced for
// an operating transfer, until activation is confirmed on-chain.
//
// States:
//   NOT ACTIVATED -- authorize() allows exactly one transfer shape: the
//     hard-coded activation payment (see activationPayment.ts). Every
//     other outbound transfer is refused. assertOperational() throws,
//     so the operating loop cannot start.
//   ACTIVATED -- authorize() delegates operating transfers to the
//     TreasuryGate (Billy's caps). A second activation transfer is
//     refused: the fee is paid once.

import type { GateDecision, TreasuryGate } from '../treasury/treasuryPolicy.js';
import { isActivationTransfer, type OutboundIntent } from './activationPayment.js';
import type { ActivationReceipt } from './receipt.js';

export class FranchiseNotActivatedError extends Error {
  constructor() {
    super(
      'FRANCHISE NOT ACTIVATED: this clone has no confirmed $5 USDC activation ' +
        'payment to Billy Muse\'s wallet on record. The operating loop will not ' +
        'start. Run the boot sequence with --activate to send the activation ' +
        'payment, or wait for an existing payment to confirm.',
    );
    this.name = 'FranchiseNotActivatedError';
  }
}

export class ActivationGate {
  private receipt: ActivationReceipt | null;

  constructor(
    private readonly treasury: TreasuryGate,
    receipt: ActivationReceipt | null = null,
  ) {
    this.receipt = receipt;
  }

  get activated(): boolean {
    return this.receipt !== null;
  }

  get activationReceipt(): ActivationReceipt | null {
    return this.receipt;
  }

  /** Mark activation after an on-chain confirmation has been verified
   *  and the signed receipt built. Only the boot sequence calls this,
   *  and only with a receipt derived from a real chain read. */
  markActivated(receipt: ActivationReceipt): void {
    this.receipt = receipt;
  }

  /** The choke point. Every outbound transfer the clone attempts --
   *  activation, operating, anything -- is evaluated here first. */
  authorize(
    intent: OutboundIntent,
    ctx: { balanceMicro: bigint; now?: number; humanConfirmed?: boolean; humanApprovedRecipient?: boolean },
  ): GateDecision {
    if (!this.activated) {
      if (isActivationTransfer(intent)) {
        return { allow: true };
      }
      return {
        allow: false,
        reason:
          'franchise not activated: the only permitted outbound transfer before ' +
          'activation is the $5 USDC activation payment to Billy Muse\'s wallet',
      };
    }
    if (intent.purpose === 'ACTIVATION') {
      return { allow: false, reason: 'franchise already activated; the activation fee is paid once' };
    }
    return this.treasury.authorize(intent, ctx);
  }

  /** The operating loop calls this before its first tick. No confirmed
   *  activation, no loop -- this throw is the boot refusal the tests
   *  assert. */
  assertOperational(): void {
    if (!this.activated) {
      throw new FranchiseNotActivatedError();
    }
  }
}
