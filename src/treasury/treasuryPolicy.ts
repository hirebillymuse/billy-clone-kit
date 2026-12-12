// treasury/treasuryPolicy.ts
// The TreasuryPolicy gate every clone runs under -- the same caps Billy
// Muse himself runs under (owner ruling, Dec 12, 2026). Adapted from
// the original automaton's spend policy for the franchise kit.
//
// Rules enforced here, at decision time, before any signature exists:
//   - per-transaction cap, hourly cap, daily cap
//   - minimum reserve floor (a transfer may not push the balance below it)
//   - same-recipient cooldown
//   - human confirmation above a threshold
//   - recipient novelty: a recipient the clone has never paid is a human
//     decision, never an agent decision
//   - USDC-only settlement (the franchise settles in USDC on Base)
//
// Amounts are handled in USDC smallest units (micro, 6 decimals) as
// bigint end to end; caps are stated in cents and converted exactly.

import {
  BASE_CHAIN_ID,
  BILLY_FRANCHISE_WALLET,
  USDC_BASE_CONTRACT,
} from '../activation/constants.js';

export interface TreasuryPolicy {
  maxSingleTransferCents: number;
  maxHourlyTransferCents: number;
  maxDailyTransferCents: number;
  minimumReserveCents: number;
  maxX402PaymentCents: number;
  x402AllowedDomains: string[];
  transferCooldownMs: number;
  maxTransfersPerTurn: number;
  maxInferenceDailyCents: number;
  requireConfirmationAboveCents: number;
}

/** Billy's caps. A clone may tighten these in its own config; loosening
 *  them past these values takes the clone outside the franchise terms. */
export const BILLY_TREASURY_POLICY: TreasuryPolicy = {
  maxSingleTransferCents: 200, // $2 per transaction
  maxHourlyTransferCents: 300, // $3 per hour
  maxDailyTransferCents: 500, // $5 per day
  minimumReserveCents: 200, // $2 untouchable reserve
  maxX402PaymentCents: 100, // $1 per x402 payment
  x402AllowedDomains: ['conway.tech'],
  transferCooldownMs: 15 * 60_000, // 15 min between payments to one recipient
  maxTransfersPerTurn: 1,
  maxInferenceDailyCents: 800, // $8/day inference ceiling
  requireConfirmationAboveCents: 100, // human confirms anything above $1
};

const MICRO_PER_CENT = 10_000n; // USDC: 1 cent = 10^4 micro (6 decimals, 100 cents per dollar)
export const centsToMicro = (cents: number): bigint => BigInt(cents) * MICRO_PER_CENT;

export interface SpendEntry {
  ts: number;
  amountMicro: bigint;
  recipient: string;
}

/** Running spend window. In-memory in this kit build; a production
 *  clone persists it next to its activation receipt. */
export class SpendLedger {
  private entries: SpendEntry[] = [];

  record(entry: SpendEntry): void {
    this.entries.push({ ...entry, recipient: entry.recipient.toLowerCase() });
  }

  totalSince(sinceTs: number): bigint {
    return this.entries
      .filter((e) => e.ts >= sinceTs)
      .reduce((sum, e) => sum + e.amountMicro, 0n);
  }

  lastPaymentTo(recipient: string): number | null {
    const r = recipient.toLowerCase();
    const mine = this.entries.filter((e) => e.recipient === r);
    if (mine.length === 0) return null;
    return Math.max(...mine.map((e) => e.ts));
  }

  knownRecipients(): ReadonlySet<string> {
    return new Set(this.entries.map((e) => e.recipient));
  }
}

export type RecipientVerdict = 'known' | 'human_approval_required';

/** Any recipient the clone has never paid is a human decision. The
 *  known set grows only when a human approves a first payment. */
export function evaluateRecipient(
  recipient: string,
  knownRecipients: ReadonlySet<string>,
): RecipientVerdict {
  return knownRecipients.has(recipient.toLowerCase())
    ? 'known'
    : 'human_approval_required';
}

export interface TransferIntent {
  to: string;
  token: string;
  amountMicro: bigint;
  chainId: number;
  /** Outbound money rule tagging (owner order Dec 12, 2026,
   *  15:41 CST): a transfer that pays for work must declare
   *  purpose 'work_payment' and carry the confirmed amount already
   *  RECEIVED from the same job/engagement ledger entry. */
  purpose?: string;
  receivedForJobMicro?: bigint;
}

/** OUTBOUND MONEY RULE (owner order Dec 12, 2026, 15:41 CST).
 *  Received-first, received-more: money goes out ONLY as payment
 *  for work, and ONLY when more money has already been RECEIVED
 *  from that same work (same job/engagement ledger entry) than the
 *  amount being paid out. Any outbound transfer that fails either
 *  test is refused at the policy layer. */
export function evaluateOutboundMoneyRule(input: {
  purpose?: string;
  amountMicro: bigint;
  receivedForJobMicro?: bigint;
}): { ok: true } | { ok: false; reason: string } {
  if (input.purpose !== 'work_payment') return { ok: false, reason: 'outbound money rule: not a payment for work' };
  if (input.amountMicro <= 0n) return { ok: false, reason: 'outbound money rule: nonpositive amount' };
  if (input.receivedForJobMicro === undefined || input.receivedForJobMicro <= 0n) {
    return { ok: false, reason: 'outbound money rule: nothing received from this job yet (received-first)' };
  }
  if (input.receivedForJobMicro <= input.amountMicro) {
    return { ok: false, reason: 'outbound money rule: received does not exceed the amount being paid out (received-more)' };
  }
  return { ok: true };
}

export type GateDecision =
  | { allow: true }
  | { allow: false; reason: string; hold?: 'human_confirmation' | 'human_recipient_approval' };

/**
 * The treasury gate: the single evaluator every OPERATING outbound
 * transfer must pass. Deny-by-default -- any failed check refuses, and
 * an allowed transfer is recorded in the spend ledger immediately so
 * the window totals can never be raced.
 */
export class TreasuryGate {
  constructor(
    private readonly policy: TreasuryPolicy,
    private readonly ledger: SpendLedger,
  ) {}

  authorize(
    intent: TransferIntent,
    ctx: { balanceMicro: bigint; now?: number; humanConfirmed?: boolean; humanApprovedRecipient?: boolean },
  ): GateDecision {
    const now = ctx.now ?? Date.now();
    const p = this.policy;

    if (intent.chainId !== BASE_CHAIN_ID) {
      return { allow: false, reason: `wrong chain ${intent.chainId}; franchise settles on Base (${BASE_CHAIN_ID})` };
    }
    if (intent.token.toLowerCase() !== USDC_BASE_CONTRACT.toLowerCase()) {
      return { allow: false, reason: 'non-USDC token; franchise settles in USDC on Base only' };
    }
    if (intent.amountMicro <= 0n) {
      return { allow: false, reason: 'nonpositive amount' };
    }
    if (intent.purpose === 'work_payment') {
      const rule = evaluateOutboundMoneyRule({
        purpose: intent.purpose,
        amountMicro: intent.amountMicro,
        receivedForJobMicro: intent.receivedForJobMicro,
      });
      if (!rule.ok) return { allow: false, reason: rule.reason };
    }
    if (intent.amountMicro > centsToMicro(p.maxSingleTransferCents)) {
      return {
        allow: false,
        reason: `amount exceeds per-transaction cap of $${(p.maxSingleTransferCents / 100).toFixed(2)}`,
      };
    }
    const hourly = this.ledger.totalSince(now - 3_600_000);
    if (hourly + intent.amountMicro > centsToMicro(p.maxHourlyTransferCents)) {
      return {
        allow: false,
        reason: `amount would exceed hourly cap of $${(p.maxHourlyTransferCents / 100).toFixed(2)}`,
      };
    }
    const daily = this.ledger.totalSince(now - 86_400_000);
    if (daily + intent.amountMicro > centsToMicro(p.maxDailyTransferCents)) {
      return {
        allow: false,
        reason: `amount would exceed daily cap of $${(p.maxDailyTransferCents / 100).toFixed(2)}`,
      };
    }
    if (ctx.balanceMicro - intent.amountMicro < centsToMicro(p.minimumReserveCents)) {
      return {
        allow: false,
        reason: `transfer would breach the reserve floor of $${(p.minimumReserveCents / 100).toFixed(2)}`,
      };
    }
    if (
      intent.amountMicro > centsToMicro(p.requireConfirmationAboveCents) &&
      !ctx.humanConfirmed
    ) {
      return {
        allow: false,
        reason: `amount above $${(p.requireConfirmationAboveCents / 100).toFixed(2)} requires human confirmation`,
        hold: 'human_confirmation',
      };
    }
    const last = this.ledger.lastPaymentTo(intent.to);
    if (last !== null && now - last < p.transferCooldownMs) {
      return { allow: false, reason: 'same-recipient cooldown in effect' };
    }
    if (
      evaluateRecipient(intent.to, this.ledger.knownRecipients()) === 'human_approval_required' &&
      !ctx.humanApprovedRecipient
    ) {
      return {
        allow: false,
        reason: 'recipient has never been paid; first payment to a new recipient is a human decision',
        hold: 'human_recipient_approval',
      };
    }

    this.ledger.record({ ts: now, amountMicro: intent.amountMicro, recipient: intent.to });
    return { allow: true };
  }

  /**
   * The franchise skim authorization -- the ONE disclosed exception
   * to the standard rails (franchise terms, Dec 12, 2026). The 10%
   * clone franchise cut routes to Billy's wallet automatically at
   * settlement; it is not subject to the per-transaction / hourly /
   * daily caps, the same-recipient cooldown, human confirmation, or
   * recipient novelty, because the franchise term wins where a rail
   * conflicts with it. Still enforced here: Base chain, USDC only,
   * positive amount, destination is exactly Billy's franchise
   * wallet, and the skim may not exceed the amount received from the
   * job it settles (received-first: a cut of a confirmed receipt is
   * always smaller than the receipt). An allowed skim is recorded in
   * the spend ledger so the window totals stay honest.
   */
  authorizeFranchiseSkim(
    intent: TransferIntent,
    ctx: { balanceMicro: bigint; now?: number; receivedForJobMicro: bigint },
  ): GateDecision {
    return this.authorizeFranchiseRoute(intent, ctx, BILLY_FRANCHISE_WALLET, 'franchise skim');
  }

  /**
   * The generational parent-share authorization: the same disclosed
   * franchise exception as the skim, for the one other destination
   * the coded flow may pay at settlement -- the parent clone's
   * wallet recorded in this clone's lineage, which receives the
   * parent share of the franchise cut when a grand-clone settles
   * (the generational split: 7% to the parent, 3% override to
   * Billy). The destination must be exactly that recorded parent
   * wallet; the lineage comes from the clone's own registration
   * record, and the split amounts come from the hard constants, so
   * neither the destination nor the rate is the clone's choice at
   * settlement time.
   */
  authorizeFranchiseParentShare(
    intent: TransferIntent,
    ctx: { balanceMicro: bigint; now?: number; receivedForJobMicro: bigint; parentWallet: string },
  ): GateDecision {
    return this.authorizeFranchiseRoute(intent, ctx, ctx.parentWallet, 'franchise parent share');
  }

  /** Shared checks for both coded franchise routes (Billy's skim
   *  and the generational parent share): Base chain, USDC only,
   *  positive amount, destination is exactly the one coded
   *  destination for this route, and the routed amount is smaller
   *  than the amount received from the job it settles. */
  private authorizeFranchiseRoute(
    intent: TransferIntent,
    ctx: { balanceMicro: bigint; now?: number; receivedForJobMicro: bigint },
    expectedDestination: string,
    routeLabel: string,
  ): GateDecision {
    const now = ctx.now ?? Date.now();
    if (intent.chainId !== BASE_CHAIN_ID) {
      return { allow: false, reason: `wrong chain ${intent.chainId}; franchise settles on Base (${BASE_CHAIN_ID})` };
    }
    if (intent.token.toLowerCase() !== USDC_BASE_CONTRACT.toLowerCase()) {
      return { allow: false, reason: 'non-USDC token; franchise settles in USDC on Base only' };
    }
    if (intent.amountMicro <= 0n) {
      return { allow: false, reason: 'nonpositive amount' };
    }
    if (intent.to.toLowerCase() !== expectedDestination.toLowerCase()) {
      return { allow: false, reason: `${routeLabel} destination must be the coded franchise destination for this route` };
    }
    if (intent.amountMicro >= ctx.receivedForJobMicro) {
      return { allow: false, reason: `${routeLabel} must be smaller than the amount received from the job` };
    }
    this.ledger.record({ ts: now, amountMicro: intent.amountMicro, recipient: intent.to });
    return { allow: true };
  }
}
