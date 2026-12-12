// tests/offers-fleet.test.ts
// Mechanisms 19, 20, 23, and 25: fleet field trials (30% of the
// collected vendor budget), multi-clone crew assembly (buyer-paid
// 4%), the distributed sponsored output network ($25/clone/month,
// 40/60 after collection, hard placement exclusions), and the
// sequenced enterprise clone pilot packet ($2,500 per 10-clone
// cohort).

import { describe, expect, it } from 'vitest';
import { assertCleanCopy } from '../src/offers/catalog.js';
import {
  assembleCrew,
  assemblyFeeCents,
  STANDARD_CREW_PACKAGES,
} from '../src/offers/crew.js';
import {
  createPilot,
  MAX_SEATS,
  PILOT_DISCLOSURE,
  PILOT_PRICE_CENTS,
  resultsReviewTemplate,
  securityPacketOutline,
  trainingAgenda,
} from '../src/offers/enterprisePilot.js';
import {
  assertPayableFromCollected,
  BILLY_SHARE_PCT as TRIAL_BILLY_SHARE_PCT,
  buildTrialReport,
  createTrial,
  fundTrial,
  splitBudget,
  startTrial,
  type Trial,
} from '../src/offers/fieldTrials.js';
import {
  BILLY_SHARE_PCT as SPONSOR_BILLY_SHARE_PCT,
  canPlace,
  optIn,
  optOut,
  PLACEMENT_EXCLUSIONS,
  RATE_CENTS_PER_CLONE_MONTH,
  renderPlacement,
  SponsoredInventory,
  splitSponsorRevenue,
} from '../src/offers/sponsoredNetwork.js';

const wallet = (n: number) => `0x${String(n).padStart(40, '0')}`;

function proposedTrial(): Trial {
  return createTrial({
    id: 'trial-1',
    vendorRef: 'vendor-a',
    budgetCents: 150_000,
    cohortSize: 5,
    consents: [1, 2, 3, 4, 5].map((n) => ({
      cloneWallet: wallet(n),
      optedInAt: '2026-12-12T00:00:00.000Z',
    })),
  });
}

describe('fleet field trials (mechanism 19)', () => {
  it('keeps the catalog terms: id terms and the 30% share', () => {
    expect(TRIAL_BILLY_SHARE_PCT).toBe(30);
  });

  it('rejects cohort sizes off the fixed 5/10/25 menu', () => {
    expect(() =>
      createTrial({ id: 't', vendorRef: 'v', budgetCents: 1_000, cohortSize: 7 }),
    ).toThrow(/cohort/);
    for (const size of [5, 10, 25]) {
      expect(
        createTrial({ id: 't', vendorRef: 'v', budgetCents: 1_000, cohortSize: size })
          .cohortSize,
      ).toBe(size);
    }
  });

  it('split is refused before funding, and funding requires a tx hash', () => {
    const trial = proposedTrial();
    expect(trial.state).toBe('PROPOSED');
    expect(trial.budgetCollectedTxHash).toBeNull();
    expect(() => splitBudget(trial)).toThrow(/funded/);
    expect(() => startTrial(trial)).toThrow(/collected/);
    expect(() => fundTrial(trial, '')).toThrow(/tx hash/);
  });

  it('30/70 math on 150000: billy 45000, pool 105000', () => {
    const funded = fundTrial(proposedTrial(), '0xcollected');
    expect(funded.state).toBe('FUNDED');
    expect(startTrial(funded).state).toBe('RUNNING');
    const split = splitBudget(funded);
    expect(split.billyCents).toBe(45_000);
    expect(split.participantPoolCents).toBe(105_000);
    expect(split.perCloneShareCents).toBe(21_000); // floor(105000 / 5)
    expect(split.perCloneShare).toBe(21_000);
  });

  it('per-clone payable never exceeds the collected budget', () => {
    const trial = proposedTrial();
    expect(() => assertPayableFromCollected(trial, 1)).toThrow(/collected/);
    const funded = fundTrial(trial, '0xcollected');
    expect(assertPayableFromCollected(funded, 150_000)).toBe(true);
    expect(() => assertPayableFromCollected(funded, 150_001)).toThrow(/exceeds/);
    // The per-clone shares together never exceed the collected budget.
    const split = splitBudget(funded);
    expect(split.perCloneShareCents * funded.consents.length).toBeLessThanOrEqual(150_000);
    expect(split.billyCents + split.participantPoolCents).toBe(150_000);
  });

  it('report is aggregates only and carries endorsement: none', () => {
    const funded = fundTrial(proposedTrial(), '0xcollected');
    const report = buildTrialReport(funded, [
      { cloneWallet: wallet(1), taskId: 'task-a', score: 80, notes: 'secret note' },
      { cloneWallet: wallet(2), taskId: 'task-a', score: 100, notes: 'great vendor' },
      { cloneWallet: wallet(3), taskId: 'task-b', score: 60, notes: 'ok' },
    ]);
    expect(report.endorsement).toBe('none -- participation is not an endorsement');
    expect(report.meanScore).toBe(80);
    expect(report.completionCount).toBe(3);
    expect(report.perTask).toEqual([
      { taskId: 'task-a', resultCount: 2, completionCount: 2, meanScore: 90 },
      { taskId: 'task-b', resultCount: 1, completionCount: 1, meanScore: 60 },
    ]);
    const serialized = JSON.stringify(report);
    expect(serialized).not.toContain('secret note');
    expect(serialized).not.toContain(wallet(1));
    expect(serialized).not.toContain('great vendor');
  });
});

describe('multi-clone crew assembly (mechanism 20)', () => {
  const eligible = (role: string, n: number) => ({
    cloneWallet: wallet(n),
    role,
    eligible: true,
  });

  it('exports the two fixed standard packages with evidence requirements', () => {
    expect(STANDARD_CREW_PACKAGES.map((p) => p.id)).toEqual(['content-crew', 'build-crew']);
    expect(STANDARD_CREW_PACKAGES[0].roles).toEqual(['writer', 'editor', 'researcher']);
    expect(STANDARD_CREW_PACKAGES[1].roles).toEqual(['builder', 'reviewer', 'tester']);
    for (const pkg of STANDARD_CREW_PACKAGES) {
      expect(pkg.evidenceRequirements.length).toBeGreaterThan(0);
    }
  });

  it('assembles a full crew and keeps one buyer-facing status record', () => {
    const job = assembleCrew('content-crew', [
      eligible('writer', 1),
      eligible('editor', 2),
      eligible('researcher', 3),
    ], { contractValueCents: 500_000 });
    expect(job.members).toHaveLength(3);
    expect(job.packageId).toBe('content-crew');
    expect(job.statusRecord.length).toBeGreaterThanOrEqual(1);
    expect(job.statusRecord[0].summary).toBeTruthy();
    expect(job.statusRecord[0].updatedAt).toBeTruthy();
  });

  it('refuses unfilled roles, ineligible clones, and crews under 3 clones', () => {
    // Missing the researcher role entirely.
    expect(() =>
      assembleCrew('content-crew', [eligible('writer', 1), eligible('editor', 2)]),
    ).toThrow(/researcher/);
    // Researcher present but not eligible.
    expect(() =>
      assembleCrew('content-crew', [
        eligible('writer', 1),
        eligible('editor', 2),
        { cloneWallet: wallet(3), role: 'researcher', eligible: false },
      ]),
    ).toThrow(/researcher/);
    // One clone cannot fill three roles: distinct clones required.
    expect(() =>
      assembleCrew('build-crew', [
        eligible('builder', 1),
        eligible('reviewer', 1),
        eligible('tester', 1),
      ]),
    ).toThrow();
    expect(() => assembleCrew('no-such-package', [])).toThrow(/unknown crew package/);
  });

  it('fee is 4% on 500000 = 20000, buyer-paid', () => {
    expect(assemblyFeeCents(500_000)).toBe(20_000);
    const job = assembleCrew('build-crew', [
      eligible('builder', 4),
      eligible('reviewer', 5),
      eligible('tester', 6),
    ], { contractValueCents: 500_000 });
    expect(job.assemblyFeeCents).toBe(20_000);
    expect(job.feePayer).toBe('buyer');
  });
});

describe('distributed sponsored output network (mechanism 23)', () => {
  it('keeps the catalog terms: $25/clone/month gross, Billy 40%', () => {
    expect(RATE_CENTS_PER_CLONE_MONTH).toBe(2_500);
    expect(SPONSOR_BILLY_SHARE_PCT).toBe(40);
    expect(PLACEMENT_EXCLUSIONS).toEqual([
      'shield_verdict',
      'trap_warning',
      'credential_record',
      'delivery_evidence',
    ]);
  });

  it('excluded kinds can never place, opted-in or not', () => {
    const inventory = new SponsoredInventory();
    inventory.optIn(wallet(11), 'report_footer');
    for (const kind of PLACEMENT_EXCLUSIONS) {
      inventory.optIn(wallet(11), kind);
      expect(inventory.canPlace(kind, wallet(11))).toBe(false);
      expect(canPlace(kind, wallet(11))).toBe(false);
      expect(() => renderPlacement(kind, 'SponsorCo')).toThrow(/hard-blocked/);
    }
  });

  it('placement requires opt-in, and opt-out removes it', () => {
    const inventory = new SponsoredInventory();
    expect(inventory.canPlace('report_footer', wallet(12))).toBe(false);
    inventory.optIn(wallet(12), 'report_footer');
    expect(inventory.canPlace('report_footer', wallet(12))).toBe(true);
    expect(inventory.canPlace('newsletter_link', wallet(12))).toBe(false);
    inventory.optOut(wallet(12), 'report_footer');
    expect(inventory.canPlace('report_footer', wallet(12))).toBe(false);
  });

  it('module-level inventory: opted-in non-verdict kinds can place', () => {
    optIn(wallet(13), 'newsletter_link');
    expect(canPlace('newsletter_link', wallet(13))).toBe(true);
    expect(canPlace('newsletter_link')).toBe(true);
    optOut(wallet(13));
    expect(canPlace('newsletter_link', wallet(13))).toBe(false);
  });

  it("rendered placement always contains 'Sponsored'", () => {
    const placement = renderPlacement('report_footer', 'SponsorCo supports this report');
    expect(placement.label).toBe('Sponsored');
    expect(placement.line).toBe('SponsorCo supports this report');
    expect(placement.text).toContain('Sponsored');
    expect(JSON.stringify(placement)).toContain('Sponsored');
  });

  it('split refuses at 0/unset collected, then splits 40/60 after collection', () => {
    expect(() =>
      splitSponsorRevenue({ collectedCents: 0, participatingClones: [wallet(1)] }),
    ).toThrow(/after collection/);
    expect(() => splitSponsorRevenue({ participatingClones: 2 })).toThrow(/after collection/);
    expect(() =>
      splitSponsorRevenue({ collectedCents: null, participatingClones: 2 }),
    ).toThrow(/after collection/);
    const split = splitSponsorRevenue({
      collectedCents: 10_000,
      participatingClones: [wallet(1), wallet(2), wallet(3), wallet(4)],
    });
    expect(split.billyCents).toBe(4_000);
    expect(split.clonePoolCents).toBe(6_000);
    expect(split.perCloneCents).toBe(1_500);
    // A clone count works as well as a wallet list.
    expect(splitSponsorRevenue({ collectedCents: 10_000, participatingClones: 4 }))
      .toEqual(split);
  });
});

describe('enterprise clone pilot (mechanism 25)', () => {
  it('keeps the catalog terms: $2500 per cohort, max 10 seats', () => {
    expect(PILOT_PRICE_CENTS).toBe(250_000);
    expect(MAX_SEATS).toBe(10);
    const pilot = createPilot({ cohortId: 'cohort-1', buyerRef: 'buyer-a', seats: 10 });
    expect(pilot.priceCents).toBe(250_000);
    expect(pilot.seats).toHaveLength(10);
    expect(pilot.seats[0].seatNo).toBe(1);
    expect(pilot.seats[9].seatNo).toBe(10);
    expect(pilot.state).toBe('PROPOSED');
    expect(pilot.disclosure).toBe(PILOT_DISCLOSURE);
  });

  it('refuses 11 seats, as a count and as a list', () => {
    expect(() => createPilot({ buyerRef: 'b', seats: 11 })).toThrow(/10/);
    expect(() =>
      createPilot({
        buyerRef: 'b',
        seats: Array.from({ length: 11 }, (_, i) => ({ cloneName: `clone-${i}` })),
      }),
    ).toThrow(/10/);
    const named = createPilot({ buyerRef: 'b', seats: [{ cloneName: 'Alpha' }, 'Beta'] });
    expect(named.seats).toEqual([
      { seatNo: 1, cloneName: 'Alpha' },
      { seatNo: 2, cloneName: 'Beta' },
    ]);
  });

  it('packet builders return the required sections', () => {
    const security = securityPacketOutline().map((s) => s.toLowerCase());
    for (const required of [
      'data handling',
      'no-custody statement',
      'disclosed-ai statement',
      'kill-switch',
      'audit trail',
    ]) {
      expect(security).toContain(required);
    }
    expect(trainingAgenda().length).toBeGreaterThanOrEqual(3);
    const review = resultsReviewTemplate();
    expect(review.sections.map((s) => s.toLowerCase())).toContain(
      'scale / no-scale recommendation',
    );
    expect(review.mandatoryFields.map((s) => s.toLowerCase())).toContain(
      'scale / no-scale recommendation',
    );
  });

  it('disclosure states the custody and timeline terms and passes the copy guard', () => {
    expect(PILOT_DISCLOSURE).toContain('infrastructure and credentials');
    expect(PILOT_DISCLOSURE).toContain('never takes custody of funds or keys');
    expect(PILOT_DISCLOSURE).toContain("procurement timelines are the buyer's");
    expect(() => assertCleanCopy(PILOT_DISCLOSURE, 'pilot disclosure')).not.toThrow();
  });
});
