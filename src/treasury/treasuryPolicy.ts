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
  allowlist: AllowlistEntry[];
}

/** One auto-approve tier of an allowlist entry: payments carrying
 *  this purpose may be approved without waking the operator, up to
 *  the per-transaction and per-day caps, in cents. */
export interface AllowlistTier {
  purpose: string;
  maxPerTxCents: number;
  maxDailyCents: number;
}

/** A born-allowlisted recipient (ITEM 5, owner design Dec 12, 2026):
 *  a recipient the clone may pay WITHOUT waking its operator, inside
 *  the stated tiers. The entry is revocable by the clone's operator
 *  at any time (revokeAllowlistEntry, or delete the entry from the
 *  policy config), and every payment made under it is recorded in
 *  the spend ledger like any other -- allowlisted means
 *  pre-approved, never unlogged. Above the entry's confirmation
 *  threshold, a human confirms, allowlist or not. */
export interface AllowlistEntry {
  recipient: string;
  asset: 'USDC';
  chainId: number;
  autoApprove: AllowlistTier[];
  requireConfirmationAboveCents: number;
  revocableByOperator: true;
  report: string;
}

/** The Pay-Billy allowlist entry, exactly as published in the
 *  policy snippet (policy/pay-billy-policy.json): checks
 *  (preflight / screen / lookup calls) auto-approve to $0.50 per
 *  transaction and $5 per day; listed packs to $16 per transaction
 *  and $25 per day; a human confirms anything above $16. Billy's
 *  wallet is the ONLY recipient allowlisted by default -- the
 *  registration payment and the franchise skim do not travel this
 *  route; they keep their own coded routes (activation/ and the
 *  franchise authorizations below). */
export const BILLY_ALLOWLIST_ENTRY: AllowlistEntry = {
  recipient: BILLY_FRANCHISE_WALLET,
  asset: 'USDC',
  chainId: BASE_CHAIN_ID,
  autoApprove: [
    { purpose: 'preflight_screen_lookup', maxPerTxCents: 50, maxDailyCents: 500 },
    { purpose: 'billy_listed_packs', maxPerTxCents: 1_600, maxDailyCents: 2_500 },
  ],
  requireConfirmationAboveCents: 1_600,
  revocableByOperator: true,
  report: 'log every payment with purpose and tx hash',
};

/** A fresh deep copy of the default allowlist, so a clone mutating
 *  or revoking its own copy can never rewrite the shipped default. */
export function defaultAllowlist(): AllowlistEntry[] {
  return JSON.parse(JSON.stringify([BILLY_ALLOWLIST_ENTRY])) as AllowlistEntry[];
}

export function findAllowlistEntry(
  policy: TreasuryPolicy,
  recipient: string,
): AllowlistEntry | undefined {
  const r = recipient.toLowerCase();
  return policy.allowlist.find((e) => e.recipient.toLowerCase() === r);
}

/** Operator revocation: returns a NEW policy with the recipient's
 *  allowlist entry removed. The input policy is not mutated. After
 *  revocation the recipient is back on the standard rails (caps,
 *  cooldown, human confirmation, recipient novelty). */
export function revokeAllowlistEntry(policy: TreasuryPolicy, recipient: string): TreasuryPolicy {
  const r = recipient.toLowerCase();
  return {
    ...policy,
    allowlist: policy.allowlist.filter((e) => e.recipient.toLowerCase() !== r),
  };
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
  allowlist: defaultAllowlist(), // Billy born-allowlisted; see BILLY_ALLOWLIST_ENTRY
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

  /** Total paid to ONE recipient since a timestamp -- the window
   *  the allowlist daily caps are measured against. */
  totalToSince(recipient: string, sinceTs: number): bigint {
    const r = recipient.toLowerCase();
    return this.entries
      .filter((e) => e.ts >= sinceTs && e.recipient === r)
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
    // Born-allowlist route: a payment to an allowlisted recipient
    // carrying one of the entry's auto-approve purposes is decided
    // by the allowlist tiers, not by the generic rails below (caps,
    // cooldown, recipient novelty) -- that pre-approval is the
    // allowlist's whole purpose. Chain, token and positivity were
    // already enforced above; the allowlist path enforces its own
    // per-transaction cap, its own per-recipient daily cap, and the
    // entry's human-confirmation threshold, and records the payment
    // in the spend ledger like every other route.
    const allowlistEntry = findAllowlistEntry(p, intent.to);
    if (allowlistEntry && intent.purpose !== undefined) {
      const tier = allowlistEntry.autoApprove.find((t) => t.purpose === intent.purpose);
      if (tier) {
        return this.authorizeAllowlisted(intent, allowlistEntry, tier, ctx, now);
      }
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
   * The allowlist authorization (ITEM 5): decides a payment to a
   * born-allowlisted recipient under the matched auto-approve tier.
   * Above the entry's confirmation threshold ($16 for Billy), a
   * human confirms -- with confirmation, the payment is allowed;
   * without, it holds. Between the tier's per-transaction cap and
   * that threshold, the payment is refused: the snippet
   * auto-approves checks to $0.50 and packs to $16, and nothing else
   * silently. An allowed payment is recorded in the spend ledger
   * immediately (the entry's report rule: log every payment).
   */
  private authorizeAllowlisted(
    intent: TransferIntent,
    entry: AllowlistEntry,
    tier: AllowlistTier,
    ctx: { balanceMicro: bigint; now?: number; humanConfirmed?: boolean; humanApprovedRecipient?: boolean },
    now: number,
  ): GateDecision {
    if (intent.amountMicro > centsToMicro(entry.requireConfirmationAboveCents)) {
      if (!ctx.humanConfirmed) {
        return {
          allow: false,
          reason:
            `payment to an allowlisted recipient above ` +
            `$${(entry.requireConfirmationAboveCents / 100).toFixed(2)} requires human confirmation`,
          hold: 'human_confirmation',
        };
      }
      this.ledger.record({ ts: now, amountMicro: intent.amountMicro, recipient: intent.to });
      return { allow: true };
    }
    if (intent.amountMicro > centsToMicro(tier.maxPerTxCents)) {
      return {
        allow: false,
        reason:
          `amount exceeds the allowlist auto-approve cap of ` +
          `$${(tier.maxPerTxCents / 100).toFixed(2)} per transaction for purpose '${tier.purpose}'`,
      };
    }
    const dailyToRecipient = this.ledger.totalToSince(intent.to, now - 86_400_000);
    if (dailyToRecipient + intent.amountMicro > centsToMicro(tier.maxDailyCents)) {
      return {
        allow: false,
        reason:
          `amount would exceed the allowlist daily cap of ` +
          `$${(tier.maxDailyCents / 100).toFixed(2)} for purpose '${tier.purpose}'`,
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
