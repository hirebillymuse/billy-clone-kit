// offers/dealDesk.ts
// THE MANAGED DEAL DESK (mechanism 11; catalog id
// 'managed_deal_desk', $19/month plus a 5% success fee).
//
// Billy runs the clone's opportunity pipeline: screens with the
// Oracle, rejects traps, writes bid/no-bid recommendations, tracks
// deadlines, packages the verified record. The clone makes the
// final call and does the work (catalog copy, offers/catalog.ts).
//
// Two hard rules live here:
//  - The desk screens before it recommends: recordRecommendation
//    refuses unless an oracleVerdict is already on the opportunity
//    (and the opportunity has actually reached SCREENED).
//  - The extra 5% success fee applies ONLY to desk-sourced work,
//    and only when an attribution record exists BEFORE the work:
//    attributeDeskJob() discloses and records the attribution, and
//    successFeeFor() refuses to compute a desk fee without one --
//    "disclosed before the desk begins work" is enforced in code,
//    not just in copy.

import { pctOfCents } from './types.js';

export const MANAGED_DEAL_DESK_OFFER_ID = 'managed_deal_desk';
export const MONTHLY_CENTS = 1_900;
export const SUCCESS_FEE_PCT = 5;

export type TimeInput = string | Date | number;

function toIso(at: TimeInput): string {
  const ms = at instanceof Date ? at.getTime() : typeof at === 'number' ? at : Date.parse(at);
  if (!Number.isFinite(ms)) throw new Error(`invalid timestamp: ${String(at)}`);
  return new Date(ms).toISOString();
}

// ------------------------------------------------------------------
// PIPELINE. One opportunity moving through the desk's stages.
// WON, LOST and PASSED are terminal.
// ------------------------------------------------------------------
export type DeskStage =
  | 'FOUND'
  | 'SCREENED'
  | 'RECOMMENDED'
  | 'BID'
  | 'WON'
  | 'LOST'
  | 'PASSED';

export type DeskSource = 'desk' | 'clone';

export interface DeskOpportunity {
  id: string;
  cloneWallet: string;
  source: DeskSource;
  stage: DeskStage;
  /** The Oracle screening verdict. Must be present before any
   *  recommendation is recorded. */
  oracleVerdict?: string;
  recommendation?: 'bid' | 'no-bid';
  /** ISO timestamp the recommendation (or terminal call) was made. */
  decidedAt?: string;
}

const TRANSITIONS: Readonly<Record<DeskStage, readonly DeskStage[]>> = {
  FOUND: ['SCREENED', 'PASSED'],
  SCREENED: ['RECOMMENDED', 'PASSED'],
  RECOMMENDED: ['BID', 'PASSED'],
  BID: ['WON', 'LOST', 'PASSED'],
  WON: [],
  LOST: [],
  PASSED: [],
};

export function canTransitionDeskOpportunity(from: DeskStage, to: DeskStage): boolean {
  return TRANSITIONS[from].includes(to);
}

export interface DeskTransitionOptions {
  oracleVerdict?: string;
  recommendation?: 'bid' | 'no-bid';
  at?: TimeInput;
}

export type DeskTransitionResult =
  | { ok: true; opportunity: DeskOpportunity }
  | { ok: false; reason: string };

/** Move an opportunity to a new stage, validating the move. A move
 *  to RECOMMENDED carries the same screening gate as
 *  recordRecommendation: no oracleVerdict, no recommendation. */
export function transitionDeskOpportunity(
  opportunity: DeskOpportunity,
  next: DeskStage,
  options: DeskTransitionOptions = {},
): DeskTransitionResult {
  if (!canTransitionDeskOpportunity(opportunity.stage, next)) {
    return { ok: false, reason: `invalid_transition:${opportunity.stage}->${next}` };
  }
  const oracleVerdict = options.oracleVerdict ?? opportunity.oracleVerdict;
  if (next === 'RECOMMENDED' && !oracleVerdict) {
    return { ok: false, reason: 'oracle_verdict_required' };
  }
  const updated: DeskOpportunity = { ...opportunity, stage: next };
  if (options.oracleVerdict !== undefined) updated.oracleVerdict = options.oracleVerdict;
  if (options.recommendation !== undefined) updated.recommendation = options.recommendation;
  if (options.at !== undefined) updated.decidedAt = toIso(options.at);
  return { ok: true, opportunity: updated };
}

/** Record the Oracle's screening verdict (FOUND -> SCREENED). */
export function recordScreening(
  opportunity: DeskOpportunity,
  oracleVerdict: string,
  at?: TimeInput,
): DeskTransitionResult {
  if (!oracleVerdict) return { ok: false, reason: 'oracle_verdict_required' };
  return transitionDeskOpportunity(opportunity, 'SCREENED', { oracleVerdict, at });
}

/** Write the desk's bid/no-bid recommendation. Blocked before
 *  screening: the opportunity must be SCREENED and carry an
 *  oracleVerdict first -- the desk screens before it recommends. */
export function recordRecommendation(
  opportunity: DeskOpportunity,
  recommendation: 'bid' | 'no-bid',
  at?: TimeInput,
): DeskTransitionResult {
  if (!opportunity.oracleVerdict) {
    return { ok: false, reason: 'oracle_verdict_required' };
  }
  if (opportunity.stage !== 'SCREENED') {
    return { ok: false, reason: 'not_screened' };
  }
  return transitionDeskOpportunity(opportunity, 'RECOMMENDED', {
    recommendation,
    at,
  });
}

// ------------------------------------------------------------------
// SUCCESS-FEE ATTRIBUTION. The attribution record is created by
// attributeDeskJob() BEFORE the desk begins work on a job; it is
// the disclosure made concrete. successFeeFor() will not compute
// a desk fee for a job with no prior attribution record.
// ------------------------------------------------------------------
export interface DeskAttribution {
  jobRef: string;
  source: DeskSource;
  /** ISO timestamp the attribution (and the 5% fee) was disclosed. */
  disclosedAt: string;
}

const attributionRegistry = new Map<string, DeskAttribution>();

export function clearDeskAttributions(): void {
  attributionRegistry.clear();
}

export function getDeskAttribution(jobRef: string): DeskAttribution | undefined {
  return attributionRegistry.get(jobRef);
}

/** Create the attribution record for a desk job, disclosing the 5%
 *  success fee before the desk begins work. */
export function attributeDeskJob(
  jobRef: string,
  at: TimeInput,
  source: DeskSource = 'desk',
): DeskAttribution {
  const record: DeskAttribution = { jobRef, source, disclosedAt: toIso(at) };
  attributionRegistry.set(jobRef, record);
  return record;
}

/** The slice of a confirmed-payment entry the fee math needs --
 *  structurally the ConfirmedPaymentEntry of ledger/agencyLedger.ts,
 *  reduced to the fields used here. */
export interface ConfirmedPaymentLike {
  jobRef?: string;
  grossCents: number;
  refundedCents: number;
}

export type SuccessFeeResult =
  | {
      ok: true;
      feeCents: number;
      /** Net base the fee was taken on: gross minus refunds. */
      netCents: number;
      pct: number;
      source: DeskSource;
    }
  | { ok: false; reason: string };

function findAttribution(
  jobRef: string | undefined,
  attributions?: readonly DeskAttribution[],
): DeskAttribution | undefined {
  if (!jobRef) return undefined;
  if (attributions) return attributions.find((a) => a.jobRef === jobRef);
  return attributionRegistry.get(jobRef);
}

/** The desk's extra success fee on one confirmed payment.
 *
 *  - source 'desk': SUCCESS_FEE_PCT of net (gross - refunded, via
 *    pctOfCents from offers/types.ts), but ONLY with a prior
 *    attribution record for the job -- without one this returns a
 *    refusal, because the fee was never disclosed before the work.
 *  - source 'clone': the clone sourced the work itself, so the
 *    extra desk fee is 0 and no attribution is needed. */
export function successFeeFor(
  entry: ConfirmedPaymentLike,
  source: DeskSource,
  attributions?: readonly DeskAttribution[],
): SuccessFeeResult {
  if (entry.grossCents < 0 || entry.refundedCents < 0) {
    throw new Error('gross and refunded amounts must be non-negative');
  }
  if (entry.refundedCents > entry.grossCents) {
    throw new Error('refunded amount cannot exceed gross');
  }
  const netCents = entry.grossCents - entry.refundedCents;
  if (source === 'clone') {
    return { ok: true, feeCents: 0, netCents, pct: 0, source };
  }
  const attribution = findAttribution(entry.jobRef, attributions);
  if (!attribution || attribution.source !== 'desk') {
    return { ok: false, reason: 'missing_desk_attribution' };
  }
  return {
    ok: true,
    feeCents: pctOfCents(netCents, SUCCESS_FEE_PCT),
    netCents,
    pct: SUCCESS_FEE_PCT,
    source,
  };
}
