// offers/settlementRail.ts
// SAME-DAY SETTLEMENT RAIL (mechanism 18; catalog id
// 'same_day_settlement'). Route a buyer payment through Billy's
// collection path and, once the full cleared amount for that job
// is received and confirmed, the clone receives 94% the same day
// instead of waiting out the settlement cycle. The 6% fee is the
// price of timing, disclosed in the catalog copy.
//
// HARD RULE: pending evidence never triggers a payout. Only a
// cleared chain read, carrying a tx hash and an amount equal to
// the full job price, moves a job to CLEARED. Screenshots, pending
// transfers, and venue promises land in FUNDS_PENDING and can
// never trigger a payout -- not partially, not on a second call,
// not ever. payoutInstruction refuses from every other state.
//
// This is not factoring and not an advance (see
// SETTLEMENT_RAIL_DISCLOSURE): no money moves before the full
// cleared amount is in, so the payout (94%) is always smaller
// than what was received (100%) and passes the outbound money
// rule (treasury/treasuryPolicy.ts: received-first,
// received-more) by construction. Agency payouts normally ride
// NET 90; this rail is the disclosed exception, so the
// instruction records net90Applies: false explicitly.

import { assertCleanCopy } from './catalog.js';
import { assertPositiveCents, pctOfCents } from './types.js';
import {
  centsToMicro,
  evaluateOutboundMoneyRule,
} from '../treasury/treasuryPolicy.js';

export const SETTLEMENT_RAIL_OFFER_ID = 'same_day_settlement';
export const FEE_PCT = 6;

/** Public disclosure for this rail. Checked with assertCleanCopy
 *  in tests/offers-moneyflow.test.ts. */
export const SETTLEMENT_RAIL_DISCLOSURE =
  'Same-Day Settlement Rail: route a buyer payment through this collection path and, once the full cleared amount for that job is received and confirmed, receive 94% the same day. The 6% fee is the price of timing. This is not factoring and not an advance: screenshots, pending transfers, and venue promises never trigger a payout, and no payout is made before the full cleared amount is received.';

assertCleanCopy(SETTLEMENT_RAIL_DISCLOSURE, 'settlement rail disclosure');

export type SettlementRailState =
  | 'AWAITING_FUNDS'
  | 'FUNDS_PENDING'
  | 'CLEARED'
  | 'PAID_OUT'
  | 'VOID';

export type FundsEvidenceKind =
  | 'screenshot'
  | 'pending_transfer'
  | 'venue_promise'
  | 'cleared_chain_read';

export interface FundsEvidence {
  kind: FundsEvidenceKind;
  amountCents: number;
  txHash?: string;
}

export interface SettlementRailJob {
  jobRef: string;
  /** The full job price, cents: the amount that must clear in
   *  full before any payout can be instructed. */
  priceCents: number;
  state: SettlementRailState;
  /** Amount confirmed received by a cleared chain read, cents.
   *  Stays 0 until the job reaches CLEARED. */
  receivedCents: number;
  /** Tx hash of the cleared chain read. Null until CLEARED --
   *  a hash attached to pending evidence is never stored here. */
  txHash: string | null;
  /** The most recent evidence kind seen, for the record. */
  lastEvidenceKind: FundsEvidenceKind | null;
}

export function createSettlementRailJob(jobRef: string, priceCents: number): SettlementRailJob {
  if (!jobRef) throw new Error('jobRef is required');
  assertPositiveCents(priceCents, 'priceCents');
  return {
    jobRef,
    priceCents,
    state: 'AWAITING_FUNDS',
    receivedCents: 0,
    txHash: null,
    lastEvidenceKind: null,
  };
}

/** Record funds evidence against a job. HARD RULE: only a
 *  'cleared_chain_read' with a tx hash and an amount equal to the
 *  full job price moves the job to CLEARED; every other kind (and
 *  every short or hash-less chain read) lands in FUNDS_PENDING
 *  and can never trigger a payout. */
export function markFunds(job: SettlementRailJob, evidence: FundsEvidence): SettlementRailJob {
  if (job.state === 'PAID_OUT' || job.state === 'VOID') {
    throw new Error(`cannot mark funds on a ${job.state} settlement job`);
  }
  assertPositiveCents(evidence.amountCents, 'evidence amountCents');
  job.lastEvidenceKind = evidence.kind;
  if (
    evidence.kind === 'cleared_chain_read' &&
    typeof evidence.txHash === 'string' &&
    evidence.txHash.length > 0 &&
    evidence.amountCents === job.priceCents
  ) {
    job.state = 'CLEARED';
    job.receivedCents = evidence.amountCents;
    job.txHash = evidence.txHash;
  } else {
    job.state = 'FUNDS_PENDING';
    job.receivedCents = 0;
    job.txHash = null;
  }
  return job;
}

export interface SettlementReconciliation {
  jobRef: string;
  receivedCents: number;
  feeCents: number;
  payoutCents: number;
  txHash: string;
}

export interface PayoutInstruction {
  payoutCents: number;
  feeCents: number;
  dueAt: 'same-day';
  net90Applies: false;
  reconciliation: SettlementReconciliation;
}

/** Build the payout instruction for a CLEARED job. Throws from
 *  every other state. The instruction itself does not move the
 *  job; markPaidOut records the payout once it is executed. */
export function payoutInstruction(job: SettlementRailJob): PayoutInstruction {
  if (job.state !== 'CLEARED' || job.txHash === null) {
    throw new Error(`payout requires CLEARED funds (job is ${job.state}); pending evidence never triggers a payout`);
  }
  const amountCents = job.receivedCents;
  const feeCents = pctOfCents(amountCents, FEE_PCT);
  const payoutCents = amountCents - feeCents;
  // Received (the full amount) strictly exceeds the payout (94%
  // of it), so this passes by construction; if the rule ever
  // refuses, the instruction is not issued.
  const rule = evaluateOutboundMoneyRule({
    purpose: 'work_payment',
    amountMicro: centsToMicro(payoutCents),
    receivedForJobMicro: centsToMicro(amountCents),
  });
  if (!rule.ok) throw new Error(rule.reason);
  return {
    payoutCents,
    feeCents,
    dueAt: 'same-day',
    net90Applies: false,
    reconciliation: {
      jobRef: job.jobRef,
      receivedCents: amountCents,
      feeCents,
      payoutCents,
      txHash: job.txHash,
    },
  };
}

/** Record that an instructed payout has been executed. */
export function markPaidOut(job: SettlementRailJob): SettlementRailJob {
  if (job.state !== 'CLEARED') {
    throw new Error(`only a CLEARED settlement job can be paid out (job is ${job.state})`);
  }
  job.state = 'PAID_OUT';
  return job;
}

/** Void a job that will never settle. No money moves on a void. */
export function voidJob(job: SettlementRailJob): SettlementRailJob {
  if (job.state === 'PAID_OUT') throw new Error('a paid-out settlement job cannot be voided');
  job.state = 'VOID';
  return job;
}
