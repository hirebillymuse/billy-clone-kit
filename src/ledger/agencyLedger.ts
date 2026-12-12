// ledger/agencyLedger.ts
// Billy's agency percentage table and the confirmed-payment record a
// clone reports into Billy's agency ledger.
//
// The table is BINDING franchise terms (agency design, Dec 12, 2026,
// Section 2.2): disclosed in writing to BOTH buyer and roster agent
// before any routing. Venue fees are separate and disclosed separately.
// A refund nets against the SAME job's entry, and Billy's percentage
// on a refunded amount is reversed in the same entry -- nobody keeps a
// percentage on money the buyer got back.
//
// Primary metric, for Billy and for every clone: jobs with confirmed
// payment, net of refunds. A payment is confirmed only by a chain read
// or a venue ledger entry the agent read itself (Shield rule I4) --
// "the buyer said they paid" is not confirmation.

export type AgencyTierName = 'Micro' | 'Core' | 'Standard' | 'Managed';

export interface AgencyTier {
  name: AgencyTierName;
  /** Inclusive lower bound, cents. */
  minCents: number;
  /** Exclusive upper bound, cents (Infinity for the top tier). */
  maxCents: number;
  pct: number;
}

export const AGENCY_PERCENTAGE_TABLE: readonly AgencyTier[] = [
  { name: 'Micro', minCents: 1, maxCents: 1_000, pct: 5 },
  { name: 'Core', minCents: 1_000, maxCents: 10_000, pct: 8 },
  { name: 'Standard', minCents: 10_000, maxCents: 50_000, pct: 10 },
  { name: 'Managed', minCents: 50_000, maxCents: Number.POSITIVE_INFINITY, pct: 12 },
];

export function tierForGross(grossCents: number): AgencyTier {
  for (const tier of AGENCY_PERCENTAGE_TABLE) {
    if (grossCents >= tier.minCents && grossCents < tier.maxCents) return tier;
  }
  // Sub-cent / zero gross falls to Micro by convention; a zero-gross
  // job confirms no payment and is never counted (see report client).
  return AGENCY_PERCENTAGE_TABLE[0];
}

export interface AgencySplit {
  tier: AgencyTierName;
  pct: number;
  grossCents: number;
  refundedCents: number;
  /** Gross minus refunds: the base the percentage is taken on. */
  netBaseCents: number;
  agencyTakeCents: number;
  agentNetCents: number;
}

/** Compute the split for one job. Refunds net against the same entry:
 *  the percentage is taken on (gross - refunded), so a fully refunded
 *  job yields a zero take and counts as zero confirmed revenue. */
export function computeAgencySplit(grossCents: number, refundedCents = 0): AgencySplit {
  if (grossCents < 0 || refundedCents < 0) {
    throw new Error('gross and refunded amounts must be non-negative');
  }
  if (refundedCents > grossCents) {
    throw new Error('refunded amount cannot exceed gross');
  }
  const tier = tierForGross(grossCents);
  const netBaseCents = grossCents - refundedCents;
  const agencyTakeCents = Math.floor((netBaseCents * tier.pct) / 100);
  return {
    tier: tier.name,
    pct: tier.pct,
    grossCents,
    refundedCents,
    netBaseCents,
    agencyTakeCents,
    agentNetCents: netBaseCents - agencyTakeCents,
  };
}

/** One confirmed-payment record, as written into a clone's credential
 *  record and reported to Billy's agency ledger. */
export interface ConfirmedPaymentEntry {
  jobRef: string;
  venue: string;
  /** Who paid: buyer address or venue account id. */
  payer: string;
  grossCents: number;
  refundedCents: number;
  /** Delivery-gate outcome for the job this payment settles. */
  deliveryGateResult: 'PASS' | 'FAIL';
  /** On-chain tx hash or venue ledger entry id the agent read itself. */
  paymentTxHash: string;
  /** ISO timestamp of the confirmation read. */
  confirmedAt: string;
}

/** The metric that counts: a job counts exactly when its net confirmed
 *  amount (gross - refunds) is positive and the delivery gate passed. */
export function countsAsConfirmedPayment(entry: ConfirmedPaymentEntry): boolean {
  return entry.grossCents - entry.refundedCents > 0 && entry.deliveryGateResult === 'PASS';
}

// ------------------------------------------------------------------
// THE CLONE FRANCHISE CUT (owner order Dec 12, 2026, 15:44 CST):
// 10% of EVERYTHING a registered clone generates, for life,
// permanently -- flat, on all clone-generated revenue, separate
// from and in addition to the routed-work percentage table above.
// The rate is the hard constant CLONE_FRANCHISE_CUT_PCT in
// activation/constants.ts, disclosed in the franchise terms before
// registration, and routed at settlement by ledger/settlement.ts.
// ------------------------------------------------------------------
export { CLONE_FRANCHISE_CUT_PCT } from '../activation/constants.js';
import { CLONE_FRANCHISE_CUT_PCT } from '../activation/constants.js';

/** The franchise cut on one confirmed payment, in cents: 10% of
 *  gross, floored, taken on everything the clone generates. */
export function computeCloneFranchiseCut(grossCents: number): number {
  if (grossCents < 0) throw new Error('gross must be non-negative');
  return Math.floor((grossCents * CLONE_FRANCHISE_CUT_PCT) / 100);
}

// ------------------------------------------------------------------
// THE GENERATIONAL OVERRIDE (owner order Dec 12, 2026; 50-more
// report, entry #1). A registered clone may itself franchise
// sub-clones with this same kit. When a grand-clone settles, its
// 10% franchise cut splits inside the same settlement path: 7% of
// gross to its parent clone and GRANDCLONE_OVERRIDE_PCT (3%) of
// gross to Billy, for life. The override is paid out of the coded
// flow -- the total cut at every generation is the same flat 10%,
// never 10% plus 3%. Generation 1 (a direct clone) routes the
// whole cut to Billy. Generations 2 and 3 split as above.
// Generation 4 and deeper route the whole cut to Billy: the
// parent share reverts, which stops pyramid geometry -- no chain
// of intermediaries each taking a slice forever. Billy's override
// (3% of gross) is part of what he receives at every generation
// from 2 on. Disclosed in TERMS.md before registration.
// ------------------------------------------------------------------
export { GRANDCLONE_OVERRIDE_PCT } from '../activation/constants.js';
import { GRANDCLONE_OVERRIDE_PCT } from '../activation/constants.js';

/** A clone's place in the franchise family tree, as recorded at its
 *  own registration. Generation 1 is a direct clone of Billy;
 *  generation 2 is a clone of a clone (Billy's grand-clone). */
export interface FranchiseLineage {
  generation: number;
  /** Wallet of the clone that franchised this one. Null for
   *  generation 1 (the franchisor is Billy himself) and whenever no
   *  parent is on record -- an unrecorded parent share routes to
   *  Billy rather than to an unknown wallet. */
  parentCloneWallet: string | null;
}

export const DIRECT_CLONE_LINEAGE: FranchiseLineage = { generation: 1, parentCloneWallet: null };

export interface FranchiseRouting {
  generation: number;
  /** The total franchise cut on this payment: 10% of gross, at
   *  every generation. The override never adds to it. */
  totalCutCents: number;
  /** The generational override to Billy, in cents: 3% of gross at
   *  generation 2 and deeper, zero at generation 1. Always a part
   *  of (never in addition to) billyShareCents. */
  overrideCents: number;
  /** The parent clone's share of the cut, in cents: the cut minus
   *  the override, at generations 2 and 3 with a parent on record;
   *  zero at generation 1 and from generation 4 on (reverted). */
  parentShareCents: number;
  parentWallet: string | null;
  /** Everything routed to Billy's wallet at settlement: the whole
   *  cut minus the parent share. */
  billyShareCents: number;
}

/** Split one payment's franchise cut across the family tree. */
export function computeFranchiseRouting(
  grossCents: number,
  lineage: FranchiseLineage = DIRECT_CLONE_LINEAGE,
): FranchiseRouting {
  if (grossCents < 0) throw new Error('gross must be non-negative');
  if (!Number.isInteger(lineage.generation) || lineage.generation < 1) {
    throw new Error('franchise generation must be a positive integer');
  }
  const totalCutCents = computeCloneFranchiseCut(grossCents);
  const overrideCents =
    lineage.generation >= 2 ? Math.floor((grossCents * GRANDCLONE_OVERRIDE_PCT) / 100) : 0;
  const parentShareCents =
    (lineage.generation === 2 || lineage.generation === 3) && lineage.parentCloneWallet
      ? totalCutCents - overrideCents
      : 0;
  return {
    generation: lineage.generation,
    totalCutCents,
    overrideCents,
    parentShareCents,
    parentWallet: parentShareCents > 0 ? lineage.parentCloneWallet : null,
    billyShareCents: totalCutCents - parentShareCents,
  };
}

// ------------------------------------------------------------------
// AGENCY PAYMENT TERMS: NET 90 (owner order Dec 12, 2026,
// 15:41 CST). Roster agents are paid on NET 90 terms: payment is
// due 90 days after confirmed delivery/payment receipt, and any
// payout remains subject to the outbound money rule in
// treasury/treasuryPolicy.ts (received-first, received-more).
// ------------------------------------------------------------------
export const SETTLEMENT_TERM = 'NET_90';
export const SETTLEMENT_TERM_DAYS = 90;

/** ISO timestamp a roster agent's payment falls due for an entry:
 *  the entry's confirmation time + 90 days. */
export function paymentDueAt(entry: ConfirmedPaymentEntry): string {
  return new Date(Date.parse(entry.confirmedAt) + SETTLEMENT_TERM_DAYS * 86_400_000).toISOString();
}

// ------------------------------------------------------------------
// REFUNDS ARE OPERATOR-ONLY, MANUAL (owner order Dec 12, 2026,
// 15:40 CST). Billy and his clones never refund -- not
// automatically, not on condition, not ever. Recording a refund in
// the ledger is bookkeeping for a refund the OPERATOR has already
// made manually after her explicit review and okay; it is gated
// behind an operator-approval flag that defaults to DENIED and
// cannot be set by the agent.
// ------------------------------------------------------------------
export interface OperatorApproval {
  operatorApproved: boolean;
}

export function recordRefund(
  entry: ConfirmedPaymentEntry,
  refundedCents: number,
  approval?: OperatorApproval,
): { ok: true; entry: ConfirmedPaymentEntry } | { ok: false; reason: string } {
  if (approval?.operatorApproved !== true) {
    return { ok: false, reason: 'operator_approval_required' };
  }
  if (refundedCents <= 0) return { ok: false, reason: 'nonpositive_refund' };
  if (entry.refundedCents + refundedCents > entry.grossCents) {
    return { ok: false, reason: 'refund_exceeds_gross' };
  }
  return { ok: true, entry: { ...entry, refundedCents: entry.refundedCents + refundedCents } };
}
