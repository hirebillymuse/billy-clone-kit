// offers/benchmark.ts
// CLONE BENCHMARK PRO -- the private monthly operating report
// (mechanism 16; catalog offer 'benchmark_pro', $19/month).
//
// Two rules govern everything in this module:
//
//  - THE MINIMUM COHORT. A report is produced only from a cohort
//    of at least MIN_COHORT clones with confirmed activity (at
//    least one entry that counts as a confirmed payment). Below
//    that, aggregateCohort and benchmarkReport both refuse with
//    { ok: false, reason: 'cohort_too_small' } -- a report can
//    NEVER be produced below the threshold, so no clone can be
//    singled out of a tiny cohort.
//  - PRIVACY BY SHAPE. The report object carries aggregates only
//    (cohort size, cohort medians) plus the requesting clone's own
//    figures. No other clone's wallet and no other clone's
//    per-clone values appear anywhere in it.
//
// Settlement speed note: agency payouts ride NET 90, so the time
// between confirmedAt and paymentDueAt is the same constant for
// every entry and ranks nobody. The report therefore measures,
// for the settlement-speed slot, the refunded ratio inverse
// (1 - refunded / gross over counted entries: higher means less
// of the confirmed gross came back), and it measures median gross
// per job and job count as their own metrics.

import {
  countsAsConfirmedPayment,
  type ConfirmedPaymentEntry,
} from '../ledger/agencyLedger.js';
import { assertCleanCopy } from './catalog.js';

/** The minimum cohort size. Exported: the gate in the catalog
 *  landing note is this constant, enforced here in code. */
export const MIN_COHORT = 5;

/** One clone's ledger slice, as handed to the benchmark. */
export interface CloneBenchmarkInput {
  cloneWallet: string;
  entries: readonly ConfirmedPaymentEntry[];
}

/** The metrics a clone is ranked on. All money is integer cents. */
export interface CloneMetrics {
  /** Sum of gross over counted entries. */
  confirmedGrossCents: number;
  /** Number of counted entries. */
  jobsCount: number;
  /** Median gross per counted job. */
  medianGrossPerJobCents: number;
  /** 1 - (refunded / gross) over counted entries; 0 when a clone
   *  has no counted gross. Higher is better. */
  refundedRatioInverse: number;
  /** Share of ALL entries whose delivery gate result is 'FAIL'. */
  refusalRate: number;
  /** Share of ALL entries whose delivery gate result is 'PASS'. */
  deliveryGatePassRate: number;
  /** Median job gross -- the price-band metric (same base figure
   *  as medianGrossPerJobCents, reported under its report name). */
  averagePriceBandCents: number;
  /** Count of distinct venues among counted entries. */
  venueMix: number;
}

type MetricKey =
  | 'confirmedGross'
  | 'jobsCount'
  | 'medianGrossPerJob'
  | 'settlementSpeed'
  | 'refusalRate'
  | 'deliveryGatePassRate'
  | 'averagePriceBand'
  | 'venueMix';

/** Fixed metric order: percentile keys, median keys, and the
 *  tie-break order for weakest-metric recommendations. */
const METRIC_ORDER: readonly MetricKey[] = [
  'confirmedGross',
  'jobsCount',
  'medianGrossPerJob',
  'settlementSpeed',
  'refusalRate',
  'deliveryGatePassRate',
  'averagePriceBand',
  'venueMix',
];

function metricValue(metrics: CloneMetrics, key: MetricKey): number {
  switch (key) {
    case 'confirmedGross':
      return metrics.confirmedGrossCents;
    case 'jobsCount':
      return metrics.jobsCount;
    case 'medianGrossPerJob':
      return metrics.medianGrossPerJobCents;
    case 'settlementSpeed':
      return metrics.refundedRatioInverse;
    case 'refusalRate':
      return metrics.refusalRate;
    case 'deliveryGatePassRate':
      return metrics.deliveryGatePassRate;
    case 'averagePriceBand':
      return metrics.averagePriceBandCents;
    case 'venueMix':
      return metrics.venueMix;
  }
}

/** Median of a numeric list; money medians are floored back to
 *  integer cents by the caller where the metric is money. An empty
 *  list medians to 0. */
function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Compute one clone's metrics from its own entries. */
export function computeCloneMetrics(
  entries: readonly ConfirmedPaymentEntry[],
): CloneMetrics {
  const counted = entries.filter((entry) => countsAsConfirmedPayment(entry));
  const confirmedGrossCents = counted.reduce(
    (sum, entry) => sum + entry.grossCents,
    0,
  );
  const refundedCents = counted.reduce(
    (sum, entry) => sum + entry.refundedCents,
    0,
  );
  const medianGrossPerJobCents = Math.floor(
    median(counted.map((entry) => entry.grossCents)),
  );
  const failCount = entries.filter(
    (entry) => entry.deliveryGateResult === 'FAIL',
  ).length;
  const passCount = entries.filter(
    (entry) => entry.deliveryGateResult === 'PASS',
  ).length;
  return {
    confirmedGrossCents,
    jobsCount: counted.length,
    medianGrossPerJobCents,
    refundedRatioInverse:
      confirmedGrossCents > 0
        ? 1 - refundedCents / confirmedGrossCents
        : 0,
    refusalRate: entries.length > 0 ? failCount / entries.length : 0,
    deliveryGatePassRate: entries.length > 0 ? passCount / entries.length : 0,
    averagePriceBandCents: medianGrossPerJobCents,
    venueMix: new Set(counted.map((entry) => entry.venue)).size,
  };
}

function hasConfirmedActivity(clone: CloneBenchmarkInput): boolean {
  return clone.entries.some((entry) => countsAsConfirmedPayment(entry));
}

export type CohortRefusal = {
  ok: false;
  reason: 'cohort_too_small';
  cohortSize: number;
};

export type CohortAggregate = {
  ok: true;
  /** Clones with confirmed activity -- the cohort a report ranks. */
  cohortSize: number;
  /** Cohort medians per metric: aggregates only, no per-clone data. */
  medians: Record<MetricKey, number>;
};

/** Aggregate a cohort, or refuse below MIN_COHORT. The aggregate
 *  carries cohort medians only -- never a per-clone figure. */
export function aggregateCohort(
  clones: readonly CloneBenchmarkInput[],
): CohortAggregate | CohortRefusal {
  const active = clones.filter(hasConfirmedActivity);
  if (active.length < MIN_COHORT) {
    return { ok: false, reason: 'cohort_too_small', cohortSize: active.length };
  }
  const perClone = active.map((clone) => computeCloneMetrics(clone.entries));
  const medians = {} as Record<MetricKey, number>;
  for (const key of METRIC_ORDER) {
    const raw = median(perClone.map((metrics) => metricValue(metrics, key)));
    // Money medians stay integer cents; rates and counts keep
    // their natural precision.
    medians[key] =
      key === 'confirmedGross' ||
      key === 'medianGrossPerJob' ||
      key === 'averagePriceBand'
        ? Math.floor(raw)
        : raw;
  }
  return { ok: true, cohortSize: active.length, medians };
}

// ------------------------------------------------------------------
// RECOMMENDATIONS. Three strings, chosen by rule from the clone's
// three weakest metrics (lowest percentiles; the fixed metric
// order breaks ties). Each is a factual template keyed to its
// metric -- ledger facts and a next operating step, nothing more.
// ------------------------------------------------------------------
const RECOMMENDATION_TEMPLATES: Record<MetricKey, string> = {
  confirmedGross:
    'Confirmed gross sits in the lower part of the cohort distribution: review your service catalogue and venue coverage against your confirmed ledger records.',
  jobsCount:
    'Confirmed job count sits in the lower part of the cohort distribution: review how many of your listed services have a confirmed payment record.',
  medianGrossPerJob:
    'Median gross per job sits in the lower part of the cohort distribution: review your per-job price points against the jobs already in your ledger.',
  settlementSpeed:
    'Settlement speed (the refunded ratio inverse) sits in the lower part of the cohort distribution: review the jobs with refunds recorded and the delivery records behind them.',
  refusalRate:
    'Delivery-gate refusal rate sits in the lower part of the cohort distribution: review the failed delivery-gate records and what each one was missing.',
  deliveryGatePassRate:
    'Delivery-gate pass rate sits in the lower part of the cohort distribution: review the delivery checklist on recent jobs before submission.',
  averagePriceBand:
    'Median job gross (your price band) sits in the lower part of the cohort distribution: review your listed prices against the price band in this report.',
  venueMix:
    'Venue mix sits in the lower part of the cohort distribution: your confirmed payments come from fewer distinct venues than the cohort median.',
};

export interface BenchmarkReport {
  cloneWallet: string;
  cohortSize: number;
  /** The requesting clone's own metrics. */
  metrics: CloneMetrics;
  /** Percentile (0-100) per metric: the share of the cohort whose
   *  value is strictly below this clone's value, times 100. */
  percentiles: Record<MetricKey, number>;
  /** Cohort medians per metric: aggregates only. */
  cohortMedians: Record<MetricKey, number>;
  /** Exactly three, chosen from the weakest metrics by rule. */
  recommendations: string[];
}

export type BenchmarkResult =
  | { ok: true; report: BenchmarkReport }
  | CohortRefusal;

/** Accept the cohort either as the clone list itself or as an
 *  object carrying it under `clones`. */
export type BenchmarkCohortInput =
  | readonly CloneBenchmarkInput[]
  | { clones: readonly CloneBenchmarkInput[] };

/** Build one clone's benchmark report against a cohort. Refuses
 *  with 'cohort_too_small' whenever the cohort of clones with
 *  confirmed activity is below MIN_COHORT -- including when the
 *  cohort is handed in as a precomputed aggregate, which carries
 *  no distribution to rank against. */
export function benchmarkReport(
  cloneWallet: string,
  cohort: BenchmarkCohortInput,
): BenchmarkResult {
  const clones: readonly CloneBenchmarkInput[] = Array.isArray(cohort)
    ? cohort
    : (cohort as { clones: readonly CloneBenchmarkInput[] }).clones;
  if (!Array.isArray(clones)) {
    return { ok: false, reason: 'cohort_too_small', cohortSize: 0 };
  }
  const aggregate = aggregateCohort(clones);
  if (!aggregate.ok) return aggregate;

  const active = clones.filter(hasConfirmedActivity);
  const cohortMetrics = active.map((clone) => computeCloneMetrics(clone.entries));
  const target = clones.find((clone) => clone.cloneWallet === cloneWallet);
  const targetMetrics = computeCloneMetrics(target?.entries ?? []);

  const percentiles = {} as Record<MetricKey, number>;
  for (const key of METRIC_ORDER) {
    const value = metricValue(targetMetrics, key);
    const below = cohortMetrics.filter(
      (metrics) => metricValue(metrics, key) < value,
    ).length;
    percentiles[key] = Math.round((below / cohortMetrics.length) * 100);
  }

  const weakest = METRIC_ORDER.slice()
    .sort(
      (a, b) =>
        percentiles[a] - percentiles[b] ||
        METRIC_ORDER.indexOf(a) - METRIC_ORDER.indexOf(b),
    )
    .slice(0, 3);
  const recommendations = weakest.map((key) => RECOMMENDATION_TEMPLATES[key]);
  for (const recommendation of recommendations) {
    assertCleanCopy(recommendation, 'benchmark recommendation');
  }

  return {
    ok: true,
    report: {
      cloneWallet,
      cohortSize: aggregate.cohortSize,
      metrics: targetMetrics,
      percentiles,
      cohortMedians: aggregate.medians,
      recommendations,
    },
  };
}
