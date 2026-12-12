// offers/pricingAutopilot.ts
// Clone Pricing Autopilot (catalog mechanism 13, offer
// 'pricing_autopilot'): per-opportunity pricing recommendations --
// bid floors, package prices, rush premiums, walk-away thresholds --
// from a clone's costs, capacity, confirmed history, and an optional
// market band. $29/month plus 1% of gross managed through Autopilot:
// the 1% applies only to gross recorded against recommendations the
// clone ACCEPTED (see managedFeeCents below). The clone accepts or
// overrides every recommendation; overrides are logged in the
// decision record, never silently applied.
//
// All money is integer cents. The rules here are deterministic: the
// same input always produces the same recommendation and the same
// rationale strings, and every adjustment that moves a price appends
// a factual rationale string.

import { assertNonNegativeCents, assertPositiveCents, pctOfCents } from './types.js';

export const OFFER_ID = 'pricing_autopilot' as const;
export const PRICING_AUTOPILOT_OFFER_ID = OFFER_ID;

/** Subscription price, cents per month ($29/month). Matches
 *  catalog.ts mechanism 13 (priceCents / monthlyCents 2_900). */
export const MONTHLY_CENTS = 2_900;

/** Managed fee: 1% of gross managed through ACCEPTED Autopilot
 *  recommendations. Matches catalog.ts mechanism 13 (pct 1). */
export const MANAGED_FEE_PCT = 1;

/** Floor markup over cost: the bid floor is cost plus 25%. */
export const FLOOR_MARKUP_PCT = 25;
/** Package uplift applied when free capacity is scarce. */
export const SCARCITY_UPLIFT_PCT = 15;
/** Free capacity below this percentage counts as scarce. */
export const SCARCITY_THRESHOLD_PCT = 25;
/** Rush premium, as a percentage, when a rush is requested. */
export const RUSH_PREMIUM_PCT = 25;

export interface PricingHistory {
  confirmedJobs: number;
  medianJobCents: number;
  passRatePct: number;
}

export interface MarketBand {
  lowCents: number;
  highCents: number;
}

export interface RecommendPriceInput {
  costCents: number;
  /** Free capacity, 0-100 (percent). */
  capacityFreePct: number;
  history: PricingHistory;
  marketBand?: MarketBand;
  rush?: boolean;
}

export interface PriceRecommendation {
  bidFloorCents: number;
  packagePriceCents: number;
  rushPremiumPct: number;
  walkAwayCents: number;
  rationale: string[];
}

/** Recommend a price for one opportunity.
 *
 *  Rules, in order:
 *   1. Floor: cost * 1.25, rounded up to whole cents.
 *   2. Package base: the median confirmed job price when history
 *      exists (at least one confirmed job with a positive median),
 *      otherwise 1.5x the floor.
 *   3. The package base is clamped to the market band when a band
 *      is supplied.
 *   4. Scarcity: free capacity below 25% lifts the package price
 *      by 15% (rounded up to whole cents).
 *   5. Rush: a 25% rush premium is reported when rush is set.
 *   6. Walk-away threshold equals the bid floor.
 *  With no history and no band, every figure derives from cost
 *  alone, and the rationale says so. */
export function recommendPrice(input: RecommendPriceInput): PriceRecommendation {
  assertPositiveCents(input.costCents, 'cost');
  if (
    !Number.isFinite(input.capacityFreePct) ||
    input.capacityFreePct < 0 ||
    input.capacityFreePct > 100
  ) {
    throw new Error('capacityFreePct must be between 0 and 100');
  }
  assertNonNegativeCents(input.history.medianJobCents, 'median job price');
  if (!Number.isInteger(input.history.confirmedJobs) || input.history.confirmedJobs < 0) {
    throw new Error('confirmedJobs must be a non-negative integer');
  }
  if (input.marketBand) {
    assertNonNegativeCents(input.marketBand.lowCents, 'market band low');
    assertNonNegativeCents(input.marketBand.highCents, 'market band high');
    if (input.marketBand.highCents < input.marketBand.lowCents) {
      throw new Error('market band high must not be below market band low');
    }
  }

  const rationale: string[] = [];

  // 1. Floor.
  const bidFloorCents = Math.ceil((input.costCents * (100 + FLOOR_MARKUP_PCT)) / 100);
  rationale.push(
    `Bid floor is cost plus ${FLOOR_MARKUP_PCT}%: ${input.costCents} cents cost gives a ${bidFloorCents} cents floor.`,
  );

  // 2. Package base.
  const hasHistory = input.history.confirmedJobs > 0 && input.history.medianJobCents > 0;
  let packagePriceCents: number;
  if (hasHistory) {
    packagePriceCents = input.history.medianJobCents;
    rationale.push(
      `Package base is the median confirmed job price of ${input.history.medianJobCents} cents from ${input.history.confirmedJobs} confirmed jobs (pass rate ${input.history.passRatePct}%).`,
    );
  } else {
    packagePriceCents = Math.ceil(bidFloorCents * 1.5);
    rationale.push(
      `No confirmed job history on record; package base is 150% of the bid floor (${packagePriceCents} cents).`,
    );
    if (!input.marketBand) {
      rationale.push('No history and no market band supplied; pricing is based on cost alone.');
    }
  }

  // 3. Clamp to the market band, when one is supplied.
  if (input.marketBand) {
    const clamped = Math.min(
      Math.max(packagePriceCents, input.marketBand.lowCents),
      input.marketBand.highCents,
    );
    if (clamped !== packagePriceCents) {
      rationale.push(
        `Package price clamped to the market band of ${input.marketBand.lowCents}-${input.marketBand.highCents} cents: ${packagePriceCents} cents becomes ${clamped} cents.`,
      );
      packagePriceCents = clamped;
    } else {
      rationale.push(
        `Package price sits inside the market band of ${input.marketBand.lowCents}-${input.marketBand.highCents} cents; no clamp applied.`,
      );
    }
  }

  // 4. Scarcity uplift.
  if (input.capacityFreePct < SCARCITY_THRESHOLD_PCT) {
    const uplifted = Math.ceil((packagePriceCents * (100 + SCARCITY_UPLIFT_PCT)) / 100);
    rationale.push(
      `Free capacity is ${input.capacityFreePct}%, below ${SCARCITY_THRESHOLD_PCT}%; package price increased by ${SCARCITY_UPLIFT_PCT}% for scarcity: ${packagePriceCents} cents becomes ${uplifted} cents.`,
    );
    packagePriceCents = uplifted;
  }

  // 5. Rush premium.
  const rushPremiumPct = input.rush ? RUSH_PREMIUM_PCT : 0;
  if (input.rush) {
    rationale.push(`Rush requested; rush premium is ${RUSH_PREMIUM_PCT}%.`);
  }

  // 6. Walk-away threshold.
  const walkAwayCents = bidFloorCents;
  rationale.push(`Walk-away threshold equals the bid floor of ${walkAwayCents} cents.`);

  return { bidFloorCents, packagePriceCents, rushPremiumPct, walkAwayCents, rationale };
}

// ------------------------------------------------------------------
// DECISION LOG. Every recommendation the clone acts on is recorded
// with its acceptance state, any override price, and the eventual
// gross outcome. The managed fee (below) reads only this log.
// ------------------------------------------------------------------

export interface DecisionRecord {
  opportunityRef: string;
  recommended: PriceRecommendation;
  /** True: the recommendation was used. False: it was rejected.
   *  Null: no decision recorded yet. */
  accepted: boolean | null;
  overridePriceCents?: number;
  outcomeGrossCents?: number;
}

export interface DecisionOutcome {
  accepted?: boolean | null;
  overridePriceCents?: number;
  outcomeGrossCents?: number;
}

/** Append a decision record to a log (an array of records) and
 *  return the stored record. The record is copied so later caller
 *  edits do not rewrite the log. */
export function logDecision(records: DecisionRecord[], record: DecisionRecord): DecisionRecord {
  const stored: DecisionRecord = {
    ...record,
    recommended: { ...record.recommended, rationale: [...record.recommended.rationale] },
  };
  records.push(stored);
  return stored;
}

/** Record the outcome of a logged decision, by opportunity ref:
 *  acceptance, an override price, and/or the gross the job actually
 *  produced. Throws when no decision was logged for the ref. */
export function recordOutcome(
  records: DecisionRecord[],
  opportunityRef: string,
  outcome: DecisionOutcome,
): DecisionRecord;
export function recordOutcome(record: DecisionRecord, outcome: DecisionOutcome): DecisionRecord;
export function recordOutcome(
  recordsOrRecord: DecisionRecord[] | DecisionRecord,
  opportunityRefOrOutcome: string | DecisionOutcome,
  maybeOutcome?: DecisionOutcome,
): DecisionRecord {
  let record: DecisionRecord;
  let outcome: DecisionOutcome;
  if (Array.isArray(recordsOrRecord)) {
    const found = recordsOrRecord.find((r) => r.opportunityRef === opportunityRefOrOutcome);
    if (!found) {
      throw new Error(`no logged decision for opportunity: ${String(opportunityRefOrOutcome)}`);
    }
    record = found;
    outcome = maybeOutcome ?? {};
  } else {
    record = recordsOrRecord;
    outcome = opportunityRefOrOutcome as DecisionOutcome;
  }
  if (outcome.accepted !== undefined) record.accepted = outcome.accepted;
  if (outcome.overridePriceCents !== undefined) {
    assertNonNegativeCents(outcome.overridePriceCents, 'override price');
    record.overridePriceCents = outcome.overridePriceCents;
  }
  if (outcome.outcomeGrossCents !== undefined) {
    assertNonNegativeCents(outcome.outcomeGrossCents, 'outcome gross');
    record.outcomeGrossCents = outcome.outcomeGrossCents;
  }
  return record;
}

/** The 1% managed fee, in cents: 1% of the summed outcome gross
 *  over records whose recommendation was ACCEPTED. Rejected and
 *  undecided records contribute nothing, however large their
 *  outcome gross -- the fee is for gross the Autopilot managed. */
export function managedFeeCents(records: readonly DecisionRecord[]): number {
  const managedGrossCents = records
    .filter((r) => r.accepted === true)
    .reduce((sum, r) => sum + (r.outcomeGrossCents ?? 0), 0);
  return pctOfCents(managedGrossCents, MANAGED_FEE_PCT);
}

/** An in-memory decision log wrapping the standalone functions. */
export class PricingDecisionLog {
  readonly records: DecisionRecord[] = [];

  logDecision(record: DecisionRecord): DecisionRecord {
    return logDecision(this.records, record);
  }

  recordOutcome(opportunityRef: string, outcome: DecisionOutcome): DecisionRecord {
    return recordOutcome(this.records, opportunityRef, outcome);
  }

  managedFeeCents(): number {
    return managedFeeCents(this.records);
  }
}
