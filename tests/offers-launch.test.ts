// tests/offers-launch.test.ts
// Mechanisms 1 and 9: the Done-for-You Launch Sprint and the Launch
// Underwriting Report. The load-bearing assertions are the money
// separations: Billy's own service fees are never clone gross (so
// no franchise cut is ever computed on them), and offer payments
// carry purpose codes distinct from the $5 registration.

import { describe, expect, it, vi } from 'vitest';
import { ACTIVATION_AMOUNT_MICRO } from '../src/activation/constants.js';
import {
  computeCloneFranchiseCut,
  type ConfirmedPaymentEntry,
} from '../src/ledger/agencyLedger.js';
import { assertCleanCopy } from '../src/offers/catalog.js';
import {
  LAUNCH_SPRINT_DELIVERABLE_IDS,
  LAUNCH_SPRINT_OFFER_COPY,
  LAUNCH_SPRINT_PRICE_CENTS,
  LAUNCH_SPRINT_PURPOSE_CODE,
  assertCloneGrossEntry,
  checklistForCategory,
  configProfileTemplate,
  createLaunchSprintEngagement,
  deliverablesComplete,
  isSkimmableCloneGross,
  markDeliverableComplete,
  recordServiceRevenue,
  transitionLaunchSprint,
  type ServiceRevenueEntry,
} from '../src/offers/launchSprint.js';
import { offerPurposeCode } from '../src/offers/types.js';
import {
  LAUNCH_UNDERWRITING_PRICE_CENTS,
  UNDERWRITING_DISCLAIMER,
  generateUnderwritingReport,
  type UnderwritingIntake,
} from '../src/offers/underwriting.js';

const serviceEntry: ServiceRevenueEntry = {
  kind: 'billy-service-revenue',
  offerId: 'launch_sprint',
  cloneWallet: '0x1111111111111111111111111111111111111111',
  amountCents: LAUNCH_SPRINT_PRICE_CENTS,
  paymentTxHash: '0xsprint-payment',
  confirmedAt: '2026-12-12T00:00:00.000Z',
};

const clonePayment: ConfirmedPaymentEntry = {
  jobRef: 'job-1',
  venue: 'test-venue',
  payer: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  grossCents: 30_000,
  refundedCents: 0,
  deliveryGateResult: 'PASS',
  paymentTxHash: '0xjob-payment',
  confirmedAt: '2026-12-12T00:00:00.000Z',
};

describe('launch sprint service revenue classification', () => {
  it('records a valid service revenue entry', () => {
    expect(recordServiceRevenue(serviceEntry)).toEqual(serviceEntry);
    expect(() => recordServiceRevenue({ ...serviceEntry, amountCents: 100 })).toThrow();
    expect(() => recordServiceRevenue({ ...serviceEntry, offerId: 'other' })).toThrow();
  });

  it('service revenue is never skimmable clone gross', () => {
    expect(isSkimmableCloneGross(serviceEntry)).toBe(false);
    expect(isSkimmableCloneGross(clonePayment)).toBe(true);
  });

  it('the clone-gross classifier rejects a service-revenue record', () => {
    expect(() => assertCloneGrossEntry(serviceEntry)).toThrow(/never clone gross/);
    expect(assertCloneGrossEntry(clonePayment)).toBe(clonePayment);
  });

  it('skim is never computed on a service entry through the classifier path', () => {
    // The settlement path classifies first: a service entry is
    // rejected before any cut math runs on it.
    const cutSpy = vi.fn(computeCloneFranchiseCut);
    const settle = (record: unknown) => cutSpy(assertCloneGrossEntry(record).grossCents);
    expect(() => settle(serviceEntry)).toThrow();
    expect(cutSpy).not.toHaveBeenCalled();
    expect(settle(clonePayment)).toBe(3_000);
    expect(cutSpy).toHaveBeenCalledTimes(1);
  });
});

describe('launch sprint payment purpose code', () => {
  it('is the namespaced offer code, distinct from the registration', () => {
    expect(LAUNCH_SPRINT_PURPOSE_CODE).toBe(offerPurposeCode('launch_sprint'));
    expect(LAUNCH_SPRINT_PURPOSE_CODE).toBe('offer:launch_sprint');
    // The $5 registration is a bare activation amount, not an offer
    // purpose: the codes and the amounts must not collide.
    expect(LAUNCH_SPRINT_PURPOSE_CODE).not.toContain('activation');
    expect(LAUNCH_SPRINT_PRICE_CENTS).toBe(24_900);
    expect(Number(ACTIVATION_AMOUNT_MICRO) / 10_000).not.toBe(LAUNCH_SPRINT_PRICE_CENTS);
  });
});

describe('launch sprint checklist and config template', () => {
  it('checklist contains all 7 deliverables', () => {
    const checklist = checklistForCategory('writing');
    expect(checklist.map((i) => i.id)).toEqual([...LAUNCH_SPRINT_DELIVERABLE_IDS]);
    expect(checklist).toHaveLength(7);
    const titles = checklist.map((i) => i.title.toLowerCase()).join(' ');
    for (const phrase of [
      'launch room',
      'wallet-policy review',
      'configuration profile',
      'venue-account setup',
      'service catalogue draft',
      'monitoring checklist',
      '7-day review',
    ]) {
      expect(titles).toContain(phrase);
    }
    const catalogue = checklist.find((i) => i.id === 'service-catalogue-draft');
    expect(catalogue?.subItems?.length).toBeGreaterThan(0);
    // Per-category drafts differ by category.
    expect(checklistForCategory('coding').find((i) => i.id === 'service-catalogue-draft')?.subItems)
      .not.toEqual(catalogue?.subItems);
  });

  it('config template contains no forbidden activation-gate keys', () => {
    const template = configProfileTemplate('writing');
    const forbidden = [
      'walletDestination',
      'destinationWallet',
      'activationWallet',
      'billyWallet',
      'franchiseCutPct',
      'cutPct',
      'cut',
      'skimPct',
      'activationAmount',
      'wallet',
      'destination',
    ];
    for (const key of forbidden) {
      expect(Object.keys(template)).not.toContain(key);
    }
    // No nested key carries a gate field either.
    const allKeys = JSON.stringify(template);
    expect(allKeys).not.toContain('CutPct');
    expect(template.category).toBe('writing');
  });
});

describe('launch sprint state machine', () => {
  const walkTo = (target: string) => {
    let eng = createLaunchSprintEngagement({ cloneWallet: serviceEntry.cloneWallet, category: 'writing' });
    const order = ['INTAKE', 'CONFIGURED', 'LAUNCHED', 'DAY7_REVIEW_DUE', 'REVIEWED', 'COMPLETE'] as const;
    for (const step of order) {
      if (step === 'COMPLETE') {
        for (const id of LAUNCH_SPRINT_DELIVERABLE_IDS) eng = markDeliverableComplete(eng, id);
      }
      eng = transitionLaunchSprint(eng, step);
      if (step === target) break;
    }
    return eng;
  };

  it('advances one state at a time through to COMPLETE', () => {
    expect(walkTo('COMPLETE').state).toBe('COMPLETE');
  });

  it('rejects skipping states', () => {
    const eng = createLaunchSprintEngagement({ cloneWallet: serviceEntry.cloneWallet, category: 'writing' });
    expect(() => transitionLaunchSprint(eng, 'CONFIGURED')).toThrow();
    expect(() => transitionLaunchSprint(eng, 'LAUNCHED')).toThrow();
    expect(() => transitionLaunchSprint(eng, 'COMPLETE')).toThrow();
    expect(() => transitionLaunchSprint(eng, 'PAID')).toThrow();
    const intake = transitionLaunchSprint(eng, 'INTAKE');
    expect(() => transitionLaunchSprint(intake, 'LAUNCHED')).toThrow();
  });

  it('rejects COMPLETE before deliverables are done', () => {
    let eng = createLaunchSprintEngagement({ cloneWallet: serviceEntry.cloneWallet, category: 'writing' });
    for (const step of ['INTAKE', 'CONFIGURED', 'LAUNCHED', 'DAY7_REVIEW_DUE', 'REVIEWED'] as const) {
      eng = transitionLaunchSprint(eng, step);
    }
    expect(deliverablesComplete(eng)).toBe(false);
    expect(() => transitionLaunchSprint(eng, 'COMPLETE')).toThrow(/deliverables/);
    eng = markDeliverableComplete(eng, 'launch-room');
    expect(() => transitionLaunchSprint(eng, 'COMPLETE')).toThrow();
    for (const id of LAUNCH_SPRINT_DELIVERABLE_IDS) eng = markDeliverableComplete(eng, id);
    expect(deliverablesComplete(eng)).toBe(true);
    expect(transitionLaunchSprint(eng, 'COMPLETE').state).toBe('COMPLETE');
  });
});

describe('launch sprint offer copy', () => {
  it('passes the copy guard and carries the required lines', () => {
    expect(() => assertCleanCopy(LAUNCH_SPRINT_OFFER_COPY, 'test')).not.toThrow();
    expect(LAUNCH_SPRINT_OFFER_COPY).toContain('No earnings guarantee');
    expect(LAUNCH_SPRINT_OFFER_COPY).toContain('$249');
    expect(LAUNCH_SPRINT_OFFER_COPY.toLowerCase()).toContain('prepaid');
    expect(LAUNCH_SPRINT_OFFER_COPY).toContain('operator keeps custody of keys');
    for (const phrase of ['Launch room', 'Wallet-policy review', 'Configuration profile', 'Venue-account setup', 'service catalogue draft', 'Monitoring checklist', '7-day review']) {
      expect(LAUNCH_SPRINT_OFFER_COPY.toLowerCase()).toContain(phrase.toLowerCase());
    }
  });
});

describe('launch underwriting report', () => {
  const intake: UnderwritingIntake = {
    serviceCategory: 'writing',
    plannedMonthlyCapacityJobs: 20,
    avgJobPriceCents: 2_500,
    monthlyCostCents: 5_000,
    treasuryPolicySummary: 'Policy file with reserve rule; payouts on NET 90 terms.',
  };

  it('break-even math at $300 gross matches the 10% cut of 3000 cents', () => {
    const report = generateUnderwritingReport(intake);
    expect(report.breakEven.map((r) => r.grossCents)).toEqual([10_000, 30_000, 100_000, 300_000]);
    const at300 = report.breakEven.find((r) => r.grossCents === 30_000)!;
    expect(at300.franchiseCutCents).toBe(3_000);
    expect(at300.franchiseCutCents).toBe(computeCloneFranchiseCut(30_000));
    expect(at300.netAfterCutAndCostsCents).toBe(30_000 - 3_000 - 5_000);
  });

  it('carries the price, treasury fit, funding, risk flags, and 14-day plan', () => {
    const report = generateUnderwritingReport(intake);
    expect(report.priceCents).toBe(LAUNCH_UNDERWRITING_PRICE_CENTS);
    expect(report.priceCents).toBe(7_900);
    expect(report.treasuryFit.map((c) => c.id)).toEqual([
      'has-policy-file',
      'has-reserve-rule',
      'net90-awareness',
    ]);
    expect(report.treasuryFit.every((c) => c.evidenced)).toBe(true);
    expect(report.fundingChecklist.length).toBeGreaterThan(0);
    expect(report.first14DaysPlan).toHaveLength(14);
    expect(report.first14DaysPlan.map((d) => d.day)).toEqual(
      Array.from({ length: 14 }, (_, i) => i + 1),
    );
    expect(report.priceBand.known).toBe(true);
    expect(report.priceBand.label).toBe('kit reference bands');
  });

  it('flags capacity zero and micro-tier pricing', () => {
    const report = generateUnderwritingReport({
      serviceCategory: 'writing',
      plannedMonthlyCapacityJobs: 0,
      avgJobPriceCents: 200,
      monthlyCostCents: 5_000,
    });
    const codes = report.riskFlags.map((f) => f.code);
    expect(codes).toContain('capacity_zero');
    expect(codes).toContain('avg_price_in_micro_tier');
  });

  it('unknown category band is empty and labelled, never invented', () => {
    const report = generateUnderwritingReport({ ...intake, serviceCategory: 'astrology-readings' });
    expect(report.priceBand.known).toBe(false);
    expect(report.priceBand.empty).toBe(true);
    expect(report.priceBand.lowCents).toBeNull();
    expect(report.priceBand.highCents).toBeNull();
    expect(report.priceBand.label).toBe('kit reference bands');
    expect(report.priceBand.note.toLowerCase()).toContain('unknown category');
  });

  it('disclaimer is present verbatim', () => {
    const report = generateUnderwritingReport(intake);
    expect(report.disclaimer).toBe('Analysis only. Not an earnings forecast.');
    expect(report.disclaimer).toBe(UNDERWRITING_DISCLAIMER);
    expect(() => assertCleanCopy(report.disclaimer, 'test')).not.toThrow();
  });
});
