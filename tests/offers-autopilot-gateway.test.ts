// tests/offers-autopilot-gateway.test.ts
// Clone Pricing Autopilot (mechanism 13): floor math, scarcity
// uplift, market-band clamp, cost-only rationale without history,
// and the 1% managed fee taken only on ACCEPTED recommendations.
// Prepaid Inference Gateway (mechanism 22): prepaid credits with a
// payment reference, cost-plus-25% debits, full refusal on
// insufficient balance or policy breach, provider routing, and the
// exact margin disclosure.

import { describe, expect, it } from 'vitest';
import {
  MANAGED_FEE_PCT,
  MONTHLY_CENTS,
  PricingDecisionLog,
  logDecision,
  managedFeeCents,
  recommendPrice,
  recordOutcome,
  type DecisionRecord,
} from '../src/offers/pricingAutopilot.js';
import {
  MARGIN_PCT,
  PROVIDERS,
  PrepaidLedger,
  marginDisclosure,
  route,
} from '../src/offers/inferenceGateway.js';

const WALLET = '0x1111111111111111111111111111111111111111';

describe('pricing autopilot constants', () => {
  it('matches the catalog: $29/month plus 1% managed', () => {
    expect(MONTHLY_CENTS).toBe(2_900);
    expect(MANAGED_FEE_PCT).toBe(1);
  });
});

describe('recommendPrice', () => {
  it('floor math: cost 10000 gives a 12500 floor and walk-away', () => {
    const rec = recommendPrice({
      costCents: 10_000,
      capacityFreePct: 100,
      history: { confirmedJobs: 5, medianJobCents: 20_000, passRatePct: 80 },
    });
    expect(rec.bidFloorCents).toBe(12_500);
    expect(rec.walkAwayCents).toBe(12_500);
    expect(rec.packagePriceCents).toBe(20_000);
    expect(rec.rushPremiumPct).toBe(0);
  });

  it('scarcity uplift: free capacity below 25% lifts the package by 15%', () => {
    const rec = recommendPrice({
      costCents: 10_000,
      capacityFreePct: 10,
      history: { confirmedJobs: 5, medianJobCents: 10_000, passRatePct: 80 },
    });
    expect(rec.packagePriceCents).toBe(11_500);
    expect(rec.rationale.join(' ')).toMatch(/scarcity/i);
  });

  it('no scarcity uplift at or above 25% free capacity', () => {
    const rec = recommendPrice({
      costCents: 10_000,
      capacityFreePct: 25,
      history: { confirmedJobs: 5, medianJobCents: 10_000, passRatePct: 80 },
    });
    expect(rec.packagePriceCents).toBe(10_000);
  });

  it('clamps the package price to the market band', () => {
    const above = recommendPrice({
      costCents: 10_000,
      capacityFreePct: 100,
      history: { confirmedJobs: 5, medianJobCents: 20_000, passRatePct: 80 },
      marketBand: { lowCents: 15_000, highCents: 18_000 },
    });
    expect(above.packagePriceCents).toBe(18_000);

    const below = recommendPrice({
      costCents: 10_000,
      capacityFreePct: 100,
      history: { confirmedJobs: 5, medianJobCents: 10_000, passRatePct: 80 },
      marketBand: { lowCents: 15_000, highCents: 18_000 },
    });
    expect(below.packagePriceCents).toBe(15_000);
  });

  it('no history and no band: bases everything on cost and says so', () => {
    const rec = recommendPrice({
      costCents: 10_000,
      capacityFreePct: 100,
      history: { confirmedJobs: 0, medianJobCents: 0, passRatePct: 0 },
    });
    // Floor 12500, package base 150% of the floor.
    expect(rec.bidFloorCents).toBe(12_500);
    expect(rec.packagePriceCents).toBe(18_750);
    expect(rec.rationale.join(' ')).toMatch(/cost alone/i);
  });

  it('rush sets a 25% rush premium', () => {
    const rec = recommendPrice({
      costCents: 10_000,
      capacityFreePct: 100,
      history: { confirmedJobs: 5, medianJobCents: 20_000, passRatePct: 80 },
      rush: true,
    });
    expect(rec.rushPremiumPct).toBe(25);
  });
});

describe('pricing decision log and managed fee', () => {
  const recommendation = recommendPrice({
    costCents: 10_000,
    capacityFreePct: 100,
    history: { confirmedJobs: 5, medianJobCents: 20_000, passRatePct: 80 },
  });

  it('managed fee is 1% of gross on accepted records only', () => {
    const records: DecisionRecord[] = [
      { opportunityRef: 'a', recommended: recommendation, accepted: true, outcomeGrossCents: 10_000 },
      { opportunityRef: 'b', recommended: recommendation, accepted: false, outcomeGrossCents: 10_000 },
      { opportunityRef: 'c', recommended: recommendation, accepted: null, outcomeGrossCents: 10_000 },
      { opportunityRef: 'd', recommended: recommendation, accepted: true },
    ];
    expect(managedFeeCents(records)).toBe(100);
  });

  it('logDecision and recordOutcome feed the managed fee', () => {
    const log = new PricingDecisionLog();
    logDecision(log.records, {
      opportunityRef: 'opp-1',
      recommended: recommendation,
      accepted: null,
    });
    recordOutcome(log.records, 'opp-1', { accepted: true, outcomeGrossCents: 50_000 });
    expect(log.records[0].accepted).toBe(true);
    expect(log.records[0].outcomeGrossCents).toBe(50_000);
    expect(managedFeeCents(log.records)).toBe(500);
    expect(log.managedFeeCents()).toBe(500);
  });

  it('recordOutcome throws for an unlogged opportunity', () => {
    expect(() => recordOutcome([], 'missing', { accepted: true })).toThrow(/no logged decision/);
  });
});

describe('inference gateway constants and disclosure', () => {
  it('margin is 25% and the disclosure string is exact', () => {
    expect(MARGIN_PCT).toBe(25);
    expect(marginDisclosure()).toBe(
      'Gateway margin: 25% over provider cost, disclosed before purchase. Credits are prepaid; no credit is extended.',
    );
  });

  it('provider table is the placeholder pair at multiplier 1', () => {
    expect(PROVIDERS).toEqual([
      { id: 'primary', costMultiplier: 1 },
      { id: 'fallback', costMultiplier: 1 },
    ]);
  });
});

describe('prepaid inference ledger', () => {
  it('credit requires a payment reference', () => {
    const ledger = new PrepaidLedger();
    expect(() => ledger.credit(WALLET, 5_000, '')).toThrow(/payment reference/);
    expect(ledger.balanceOf(WALLET)).toBe(0);
    expect(ledger.credit(WALLET, 5_000, '0xtx-credit')).toBe(5_000);
    expect(ledger.balanceOf(WALLET)).toBe(5_000);
  });

  it('debit charges cost plus 25%: cost 1000 charges 1250, margin 250', () => {
    const ledger = new PrepaidLedger();
    ledger.credit(WALLET, 5_000, '0xtx-credit');
    const result = ledger.debitForUsage(WALLET, 1_000);
    expect(result.chargedCents).toBe(1_250);
    expect(result.marginCents).toBe(250);
    expect(result.balanceAfter).toBe(3_750);
    expect(ledger.balanceOf(WALLET)).toBe(3_750);
    expect(ledger.usageRecords).toHaveLength(1);
    expect(ledger.usageRecords[0]).toMatchObject({
      wallet: WALLET,
      provider: 'primary',
      providerCostCents: 1_000,
      chargedCents: 1_250,
      marginCents: 250,
    });
    expect(typeof ledger.usageRecords[0].at).toBe('string');
  });

  it('insufficient balance refuses in full: balance and usage unchanged', () => {
    const ledger = new PrepaidLedger();
    ledger.credit(WALLET, 1_000, '0xtx-credit');
    expect(() => ledger.debitForUsage(WALLET, 1_000)).toThrow(/insufficient prepaid balance/);
    expect(ledger.balanceOf(WALLET)).toBe(1_000);
    expect(ledger.usageRecords).toHaveLength(0);
  });

  it('per-call policy cap refuses a charge above it', () => {
    const ledger = new PrepaidLedger();
    ledger.credit(WALLET, 100_000, '0xtx-credit');
    ledger.setPolicy(WALLET, { maxPerCallCents: 1_249 });
    expect(() => ledger.debitForUsage(WALLET, 1_000)).toThrow(/per-call policy cap/);
    expect(ledger.balanceOf(WALLET)).toBe(100_000);
    expect(ledger.usageRecords).toHaveLength(0);
  });

  it('daily policy cap refuses once the day total would be breached', () => {
    const ledger = new PrepaidLedger();
    ledger.credit(WALLET, 100_000, '0xtx-credit');
    ledger.setPolicy(WALLET, { maxDailyCents: 2_500 });
    const at = '2026-12-12T12:00:00.000Z';
    // First call charges 1250, inside the daily cap.
    expect(ledger.debitForUsage(WALLET, 1_000, 'primary', at).chargedCents).toBe(1_250);
    // Second call charges 1250, reaching exactly 2500: allowed.
    expect(ledger.debitForUsage(WALLET, 1_000, 'primary', at).chargedCents).toBe(1_250);
    // Third call would take the day to 3750: refused in full.
    expect(() => ledger.debitForUsage(WALLET, 1_000, 'primary', at)).toThrow(/daily policy cap/);
    expect(ledger.balanceOf(WALLET)).toBe(100_000 - 2_500);
    expect(ledger.usageRecords).toHaveLength(2);
  });
});

describe('provider routing', () => {
  it('picks primary when it is healthy', () => {
    expect(
      route([
        { id: 'primary', up: true },
        { id: 'fallback', up: true },
      ]).id,
    ).toBe('primary');
  });

  it('picks the fallback when primary is down', () => {
    expect(
      route([
        { id: 'primary', up: false },
        { id: 'fallback', up: true },
      ]).id,
    ).toBe('fallback');
  });

  it('throws when all providers are down', () => {
    expect(() =>
      route([
        { id: 'primary', up: false },
        { id: 'fallback', up: false },
      ]),
    ).toThrow(/no healthy approved/);
  });
});
