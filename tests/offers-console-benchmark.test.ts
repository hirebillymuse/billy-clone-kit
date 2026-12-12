// tests/offers-console-benchmark.test.ts
// Mechanism 5 (Operator Command Console, offers/console.ts) and
// mechanism 16 (Clone Benchmark Pro, offers/benchmark.ts): rollup
// math on hand-computed fixtures, skim reconciliation, the
// monthly statement and its copy guard, renewal windows, the
// minimum-cohort rule, percentile correctness on a known
// distribution, and the benchmark privacy shape (no foreign
// wallet anywhere in a serialized report).

import { describe, expect, it } from 'vitest';
import {
  aggregateCohort,
  benchmarkReport,
  MIN_COHORT,
  type CloneBenchmarkInput,
} from '../src/offers/benchmark.js';
import { assertCleanCopy } from '../src/offers/catalog.js';
import {
  buildOperatorRollup,
  monthlyStatement,
  reconcileSkim,
  renewalAlerts,
} from '../src/offers/console.js';
import type { ConfirmedPaymentEntry } from '../src/ledger/agencyLedger.js';

const WALLET_A = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const WALLET_B = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const WALLET_C = '0xcccccccccccccccccccccccccccccccccccccccc';

function entry(
  overrides: Partial<ConfirmedPaymentEntry> & { jobRef: string },
): ConfirmedPaymentEntry {
  return {
    venue: 'venue-1',
    payer: '0xdddddddddddddddddddddddddddddddddddddddd',
    grossCents: 0,
    refundedCents: 0,
    deliveryGateResult: 'PASS',
    paymentTxHash: '0xtx',
    confirmedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

// Clone A, hand-computed:
//  job-a1: gross 5000, refunded 1000, PASS -> counts. Net 4000.
//          Core tier (8% of 4000) = 320 take, 3680 agent net.
//          Skim on net = 10% of 4000 = 400.
//  job-a2: gross 20000, refunded 0, PASS -> counts. Net 20000.
//          Standard tier (10%) = 2000 take, 18000 agent net.
//          Skim on net = 2000.
//  job-a3: fully refunded -> does not count.
//  job-a4: delivery gate FAIL -> does not count.
// Totals over counted entries: count 2, gross 25000, refunded
// 1000, net 24000, skim 2400, agency take 2320, agent net 21680.
const cloneAEntries: ConfirmedPaymentEntry[] = [
  entry({
    jobRef: 'job-a1',
    venue: 'venue-1',
    grossCents: 5_000,
    refundedCents: 1_000,
    confirmedAt: '2026-12-10T00:00:00.000Z',
  }),
  entry({
    jobRef: 'job-a2',
    venue: 'venue-2',
    grossCents: 20_000,
    confirmedAt: '2026-12-01T00:00:00.000Z',
  }),
  entry({
    jobRef: 'job-a3',
    grossCents: 5_000,
    refundedCents: 5_000,
    confirmedAt: '2026-12-05T00:00:00.000Z',
  }),
  entry({
    jobRef: 'job-a4',
    grossCents: 8_000,
    deliveryGateResult: 'FAIL',
    confirmedAt: '2026-12-06T00:00:00.000Z',
  }),
];

const AT = '2026-12-12T00:00:00.000Z';

describe('operator rollup', () => {
  it('computes count, gross, refunds, skim, splits, due date and status per clone', () => {
    const rollup = buildOperatorRollup(
      [
        { cloneWallet: WALLET_A, entries: cloneAEntries },
        {
          cloneWallet: WALLET_B,
          entries: [
            entry({
              jobRef: 'job-b1',
              grossCents: 1_000,
              confirmedAt: '2026-08-01T00:00:00.000Z',
            }),
          ],
        },
        { cloneWallet: WALLET_C, entries: [] },
      ],
      AT,
    );

    const a = rollup[0];
    expect(a.cloneWallet).toBe(WALLET_A);
    expect(a.confirmedPaymentCount).toBe(2);
    expect(a.grossCents).toBe(25_000);
    expect(a.refundedCents).toBe(1_000);
    expect(a.netConfirmedCents).toBe(24_000);
    expect(a.franchiseSkimOwedCents).toBe(2_400);
    expect(a.agencySplits.totalNetBaseCents).toBe(24_000);
    expect(a.agencySplits.totalAgencyTakeCents).toBe(2_320);
    expect(a.agencySplits.totalAgentNetCents).toBe(21_680);
    expect(a.agencySplits.byTier.Core).toEqual({
      jobs: 1,
      netBaseCents: 4_000,
      agencyTakeCents: 320,
      agentNetCents: 3_680,
    });
    expect(a.agencySplits.byTier.Standard).toEqual({
      jobs: 1,
      netBaseCents: 20_000,
      agencyTakeCents: 2_000,
      agentNetCents: 18_000,
    });
    // Earliest due date is job-a2's: 2026-12-01 + 90 days.
    expect(a.nextSettlementDueAt).toBe('2027-03-01T00:00:00.000Z');
    // job-a1 confirmed 2026-12-10, inside the trailing 30 days.
    expect(a.status).toBe('active');

    const b = rollup[1];
    expect(b.confirmedPaymentCount).toBe(1);
    expect(b.franchiseSkimOwedCents).toBe(100);
    // 2026-08-01 + 90 days.
    expect(b.nextSettlementDueAt).toBe('2026-10-30T00:00:00.000Z');
    expect(b.status).toBe('quiet');

    const c = rollup[2];
    expect(c.confirmedPaymentCount).toBe(0);
    expect(c.grossCents).toBe(0);
    expect(c.franchiseSkimOwedCents).toBe(0);
    expect(c.nextSettlementDueAt).toBeNull();
    expect(c.status).toBe('new');
  });
});

describe('skim reconciliation', () => {
  // Reconciliation is computed on GROSS (owner decision, Ruthless
  // Move #1): job-a1 gross 5000 -> cut 500; job-a2 gross 20000 ->
  // cut 2000; expected total 2500. (The rollup's skim-OWED figure
  // above stays on net; only the reconciliation basis is gross,
  // matching the settlement record.)
  it('detects a short settlement record as a discrepancy', () => {
    const result = reconcileSkim(cloneAEntries, [
      { jobRef: 'job-a1', franchiseCutCents: 500 },
      { jobRef: 'job-a2', franchiseCutCents: 1_500 },
    ]);
    expect(result.expectedCents).toBe(2_500);
    expect(result.recordedCents).toBe(2_000);
    expect(result.discrepancyCents).toBe(500);
    expect(result.missingJobRefs).toEqual([]);
  });

  it('reports counted jobs with no settlement record as missing', () => {
    const result = reconcileSkim(cloneAEntries, [
      { jobRef: 'job-a1', franchiseCutCents: 500 },
    ]);
    expect(result.expectedCents).toBe(2_500);
    expect(result.recordedCents).toBe(500);
    expect(result.discrepancyCents).toBe(2_000);
    expect(result.missingJobRefs).toEqual(['job-a2']);
  });

  it('reconciles clean when the records match the ledger', () => {
    const result = reconcileSkim(cloneAEntries, [
      { jobRef: 'job-a1', franchiseCutCents: 500 },
      { jobRef: 'job-a2', franchiseCutCents: 2_000 },
    ]);
    expect(result.discrepancyCents).toBe(0);
    expect(result.missingJobRefs).toEqual([]);
  });
});

describe('monthly statement', () => {
  it('contains the clone, period, per-job rows, totals and skim total, and passes the copy guard', () => {
    const statement = monthlyStatement(WALLET_A, cloneAEntries, '2026-12');
    expect(statement).toContain(`Clone: ${WALLET_A}`);
    expect(statement).toContain('Period: 2026-12');
    expect(statement).toContain('job-a1');
    expect(statement).toContain('job-a2');
    expect(statement).not.toContain('job-a3');
    expect(statement).not.toContain('job-a4');
    expect(statement).toContain('Confirmed payments: 2');
    expect(statement).toContain('Total gross: 25000 cents');
    expect(statement).toContain('Total refunded: 1000 cents');
    expect(statement).toContain('Total net: 24000 cents');
    expect(statement).toContain('Franchise skim total: 2400 cents');
    expect(() => assertCleanCopy(statement, 'test statement')).not.toThrow();
  });

  it('excludes jobs confirmed outside the period', () => {
    const statement = monthlyStatement(WALLET_A, cloneAEntries, '2026-11');
    expect(statement).toContain('Confirmed payments: 0');
    expect(statement).toContain('Franchise skim total: 0 cents');
  });
});

describe('renewal alerts', () => {
  it('returns only renewals inside the window, soonest first', () => {
    const alerts = renewalAlerts(
      [
        { offerId: 'benchmark_pro', renewsAt: '2026-12-20T00:00:00.000Z' },
        { offerId: 'command_console', renewsAt: '2026-12-15T00:00:00.000Z' },
        { offerId: 'deal_room_pass', renewsAt: '2026-12-12T00:00:00.000Z' },
        { offerId: 'rescue_retainer', renewsAt: '2026-12-11T00:00:00.000Z' },
      ],
      AT,
    );
    // Default window is 7 days: Dec 12 and Dec 15 are in,
    // Dec 20 (8 days out) and Dec 11 (past) are not.
    expect(alerts.map((a) => a.offerId)).toEqual([
      'deal_room_pass',
      'command_console',
    ]);
  });

  it('honours an explicit window', () => {
    const alerts = renewalAlerts(
      [{ offerId: 'benchmark_pro', renewsAt: '2026-12-20T00:00:00.000Z' }],
      AT,
      10,
    );
    expect(alerts).toHaveLength(1);
  });
});

// Benchmark fixtures: five clones, clone k (1..5) has one counted
// PASS job of gross k * 10000 and (k - 1) FAIL jobs, so confirmed
// gross is 10000, 20000, 30000, 40000, 50000 across the cohort and
// the middle clone sits with exactly 2 of 5 values strictly below
// it on gross and on median job gross: percentile 40.
const BENCH_WALLETS = [
  '0x1111111111111111111111111111111111111111',
  '0x2222222222222222222222222222222222222222',
  '0x3333333333333333333333333333333333333333',
  '0x4444444444444444444444444444444444444444',
  '0x5555555555555555555555555555555555555555',
];

function benchCohort(): CloneBenchmarkInput[] {
  return BENCH_WALLETS.map((cloneWallet, idx) => {
    const k = idx + 1;
    const entries: ConfirmedPaymentEntry[] = [
      entry({
        jobRef: `job-c${k}-pass`,
        grossCents: k * 10_000,
        confirmedAt: '2026-12-01T00:00:00.000Z',
      }),
    ];
    for (let f = 0; f < k - 1; f += 1) {
      entries.push(
        entry({
          jobRef: `job-c${k}-fail-${f}`,
          grossCents: 1_000,
          deliveryGateResult: 'FAIL',
          confirmedAt: '2026-12-02T00:00:00.000Z',
        }),
      );
    }
    return { cloneWallet, entries };
  });
}

describe('clone benchmark pro', () => {
  it('exports the minimum cohort constant', () => {
    expect(MIN_COHORT).toBe(5);
  });

  it('refuses a cohort of 4 clones', () => {
    const four = benchCohort().slice(0, 4);
    expect(aggregateCohort(four)).toMatchObject({
      ok: false,
      reason: 'cohort_too_small',
    });
    expect(benchmarkReport(BENCH_WALLETS[0], four)).toMatchObject({
      ok: false,
      reason: 'cohort_too_small',
    });
  });

  it('refuses when only 4 of 5 clones have confirmed activity', () => {
    const cohort = benchCohort();
    cohort[4] = {
      cloneWallet: BENCH_WALLETS[4],
      entries: [
        entry({ jobRef: 'job-c5-fail-only', deliveryGateResult: 'FAIL' }),
      ],
    };
    expect(benchmarkReport(BENCH_WALLETS[0], cohort)).toMatchObject({
      ok: false,
      reason: 'cohort_too_small',
    });
  });

  it('produces a report for a cohort of 5 with correct percentiles on a known distribution', () => {
    const result = benchmarkReport(BENCH_WALLETS[2], benchCohort());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { report } = result;
    expect(report.cohortSize).toBe(5);
    expect(report.cloneWallet).toBe(BENCH_WALLETS[2]);
    expect(report.metrics.confirmedGrossCents).toBe(30_000);
    expect(report.metrics.jobsCount).toBe(1);
    // Gross 10000 and 20000 are strictly below 30000: 2/5 = 40.
    expect(report.percentiles.confirmedGross).toBe(40);
    expect(report.percentiles.averagePriceBand).toBe(40);
    expect(report.percentiles.medianGrossPerJob).toBe(40);
    // Every clone has exactly 1 counted job: none strictly below.
    expect(report.percentiles.jobsCount).toBe(0);
    // Refusal rates are 0, 1/2, 2/3, 3/4, 4/5: 2 below 2/3.
    expect(report.percentiles.refusalRate).toBe(40);
    // Pass rates are 1, 1/2, 1/3, 1/4, 1/5: 2 below 1/3.
    expect(report.percentiles.deliveryGatePassRate).toBe(40);
    // Cohort median gross is the middle value, 30000.
    expect(report.cohortMedians.confirmedGross).toBe(30_000);
  });

  it('serializes no foreign wallet or per-clone values into the report', () => {
    const result = benchmarkReport(BENCH_WALLETS[2], benchCohort());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const serialized = JSON.stringify(result.report);
    for (const wallet of BENCH_WALLETS) {
      if (wallet === BENCH_WALLETS[2]) continue;
      expect(serialized).not.toContain(wallet);
    }
    expect(serialized).toContain(BENCH_WALLETS[2]);
  });

  it('carries exactly three recommendations, all clean copy', () => {
    const result = benchmarkReport(BENCH_WALLETS[2], benchCohort());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.report.recommendations).toHaveLength(3);
    for (const recommendation of result.report.recommendations) {
      expect(recommendation.length).toBeGreaterThan(0);
      expect(() =>
        assertCleanCopy(recommendation, 'test recommendation'),
      ).not.toThrow();
    }
  });
});
