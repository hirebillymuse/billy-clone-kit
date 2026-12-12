// tests/offers-passport-acceptance.test.ts
// Clone Compliance Passport Pack (mechanism 8) and Independent
// Acceptance Management (mechanism 21): dossier validation and
// derived work history, maintenance dates, the 4% / $10-minimum
// acceptance fee, testable-criteria and one-revision-round rules,
// and the signed outcome record whose fee never depends on the
// verdict.

import { describe, expect, it } from 'vitest';
import type { ConfirmedPaymentEntry } from '../src/ledger/agencyLedger.js';
import {
  MAINTENANCE_MONTHLY_CENTS,
  PASSPORT_DISCLAIMER,
  SETUP_CENTS,
  assemblePassport,
  bumpVersion,
  isMaintenanceDue,
  validateDossier,
  type PassportInput,
} from '../src/offers/passport.js';
import {
  FEE_BASIS,
  FEE_PCT,
  MIN_FEE_CENTS,
  acceptanceFeeCents,
  beginReview,
  buildOutcomeRecord,
  canonicalOutcomePayload,
  createAcceptanceJob,
  markDelivered,
  requestRevision,
  startAcceptanceJob,
  transitionAcceptanceJob,
  type AcceptanceJob,
} from '../src/offers/acceptance.js';

const ISSUED_AT = '2026-12-12T00:00:00.000Z';

const entries: ConfirmedPaymentEntry[] = [
  {
    jobRef: 'job-1',
    venue: 'test-venue',
    payer: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    grossCents: 10_000,
    refundedCents: 1_000,
    deliveryGateResult: 'PASS',
    paymentTxHash: '0xtx1',
    confirmedAt: '2026-11-01T00:00:00.000Z',
  },
  {
    jobRef: 'job-2',
    venue: 'test-venue',
    payer: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    grossCents: 5_000,
    refundedCents: 0,
    deliveryGateResult: 'PASS',
    paymentTxHash: '0xtx2',
    confirmedAt: '2026-12-01T00:00:00.000Z',
  },
  {
    // Fully refunded: does not count.
    jobRef: 'job-3',
    venue: 'test-venue',
    payer: '0xcccccccccccccccccccccccccccccccccccccccc',
    grossCents: 7_000,
    refundedCents: 7_000,
    deliveryGateResult: 'PASS',
    paymentTxHash: '0xtx3',
    confirmedAt: '2026-12-05T00:00:00.000Z',
  },
  {
    // Delivery gate failed: does not count.
    jobRef: 'job-4',
    venue: 'test-venue',
    payer: '0xdddddddddddddddddddddddddddddddddddddddd',
    grossCents: 9_000,
    refundedCents: 0,
    deliveryGateResult: 'FAIL',
    paymentTxHash: '0xtx4',
    confirmedAt: '2026-12-06T00:00:00.000Z',
  },
];

const passportInput: PassportInput = {
  disclosedAiStatement: 'This clone is an AI agent operated under the named operator below.',
  operatorAccountability: { operatorName: 'Test Operator', contactRef: 'operator@example.com' },
  mandateScopeSummary: 'May bid on and deliver writing jobs within the treasury policy.',
  killSwitchAttestation: { attested: true, attestedAt: ISSUED_AT },
  treasuryPolicySummary: 'Outbound money moves only for work, only after more was received from that work.',
  disclosureSamples: ['AI-operated clone -- sample disclosure line.'],
  documentVersion: '1.0.0',
  issuedAt: ISSUED_AT,
};

describe('compliance passport pack (mechanism 8)', () => {
  it('prices match the catalog: $99 setup plus $9/month', () => {
    expect(SETUP_CENTS).toBe(9_900);
    expect(MAINTENANCE_MONTHLY_CENTS).toBe(900);
  });

  it('assembles a valid dossier carrying the disclaimer', () => {
    const dossier = assemblePassport(passportInput, entries);
    expect(dossier.disclaimer).toBe(PASSPORT_DISCLAIMER);
    expect(PASSPORT_DISCLAIMER).toBe(
      'Documentation pack assembled from registry records. Not a government certification or legal opinion.',
    );
    expect(validateDossier(dossier)).toEqual([]);
  });

  it('validation catches missing and invalid fields', () => {
    const missing = validateDossier({});
    expect(missing).toContain('disclosedAiStatement');
    expect(missing).toContain('operatorAccountability');
    expect(missing).toContain('mandateScopeSummary');
    expect(missing).toContain('killSwitchAttestation');
    expect(missing).toContain('treasuryPolicySummary');
    expect(missing).toContain('workHistoryExport');
    expect(missing).toContain('disclosureSamples');
    expect(missing).toContain('documentVersion');
    expect(missing).toContain('issuedAt');
    expect(missing).toContain('maintenanceDueAt');

    const dossier = assemblePassport(passportInput, entries);
    expect(validateDossier({ ...dossier, disclosedAiStatement: '  ' })).toContain(
      'disclosedAiStatement',
    );
    expect(
      validateDossier({
        ...dossier,
        operatorAccountability: { operatorName: 'Test Operator', contactRef: '' },
      }),
    ).toContain('operatorAccountability.contactRef');
    expect(
      validateDossier({
        ...dossier,
        killSwitchAttestation: { attested: false, attestedAt: ISSUED_AT },
      }),
    ).toContain('killSwitchAttestation.attested');
    expect(validateDossier({ ...dossier, disclosureSamples: [] })).toContain('disclosureSamples');
  });

  it('work history numbers match the fixture entries exactly', () => {
    const dossier = assemblePassport(passportInput, entries);
    // Only job-1 and job-2 count: job-3 is fully refunded, job-4 failed the gate.
    expect(dossier.workHistoryExport).toEqual({
      confirmedCount: 2,
      grossCents: 15_000,
      refundedCents: 1_000,
      netCents: 14_000,
      firstConfirmedAt: '2026-11-01T00:00:00.000Z',
      lastConfirmedAt: '2026-12-01T00:00:00.000Z',
      txRefs: ['0xtx1', '0xtx2'],
    });
  });

  it('work history is derived from entries, never from free-text input', () => {
    const empty = assemblePassport(passportInput, []);
    expect(empty.workHistoryExport.confirmedCount).toBe(0);
    expect(empty.workHistoryExport.grossCents).toBe(0);
    expect(empty.workHistoryExport.netCents).toBe(0);
    expect(empty.workHistoryExport.firstConfirmedAt).toBeNull();
    expect(empty.workHistoryExport.lastConfirmedAt).toBeNull();
    expect(empty.workHistoryExport.txRefs).toEqual([]);
    expect(validateDossier(empty)).toEqual([]);
  });

  it('maintenance falls due exactly 30 days after issue', () => {
    const dossier = assemblePassport(passportInput, entries);
    expect(dossier.maintenanceDueAt).toBe('2027-01-11T00:00:00.000Z');
    expect(isMaintenanceDue(dossier, '2027-01-10T23:59:59.000Z')).toBe(false);
    expect(isMaintenanceDue(dossier, '2027-01-11T00:00:00.000Z')).toBe(true);
    expect(isMaintenanceDue(dossier, new Date('2027-02-01T00:00:00.000Z'))).toBe(true);
  });

  it('bumpVersion increments the version and pushes maintenance out 30 days', () => {
    const dossier = assemblePassport(passportInput, entries);
    const bumped = bumpVersion(dossier, '2027-01-11T00:00:00.000Z');
    expect(bumped.documentVersion).toBe('1.0.1');
    expect(bumped.issuedAt).toBe('2027-01-11T00:00:00.000Z');
    expect(bumped.maintenanceDueAt).toBe('2027-02-10T00:00:00.000Z');
    expect(validateDossier(bumped)).toEqual([]);
    // The original is unchanged.
    expect(dossier.documentVersion).toBe('1.0.0');
    expect(dossier.maintenanceDueAt).toBe('2027-01-11T00:00:00.000Z');
    expect(() => bumpVersion({ ...dossier, documentVersion: 'v1' }, ISSUED_AT)).toThrow();
  });
});

function makeJob(jobValueCents = 30_000): AcceptanceJob {
  return createAcceptanceJob({
    id: 'acc-1',
    jobRef: 'job-42',
    jobValueCents,
    criteria: [
      { id: 'c1', description: 'Delivers a file of at least 1,000 words', testable: true },
      { id: 'c2', description: 'Passes the delivery checklist with zero errors', testable: true },
    ],
  });
}

function jobUnderReview(jobValueCents = 30_000): AcceptanceJob {
  return beginReview(markDelivered(startAcceptanceJob(makeJob(jobValueCents))));
}

describe('independent acceptance management (mechanism 21)', () => {
  it('fee constants match the catalog: 4% with a $10 minimum', () => {
    expect(FEE_PCT).toBe(4);
    expect(MIN_FEE_CENTS).toBe(1_000);
    expect(FEE_BASIS).toBe('workflow regardless of verdict');
  });

  it('acceptance fee: 4% above the minimum on a $300 job is 1200 cents', () => {
    expect(acceptanceFeeCents(30_000)).toBe(1_200);
  });

  it('acceptance fee: the $10 minimum binds on a $100 job', () => {
    expect(acceptanceFeeCents(10_000)).toBe(1_000);
    expect(acceptanceFeeCents(25_000)).toBe(1_000); // exactly at the crossover
  });

  it('untestable criteria are rejected by id', () => {
    expect(() =>
      createAcceptanceJob({
        id: 'acc-bad',
        jobRef: 'job-9',
        jobValueCents: 30_000,
        criteria: [
          { id: 'good-1', description: 'Word count at least 1,000', testable: true },
          { id: 'vague-1', description: 'Feels high quality', testable: false },
          { id: 'vague-2', description: 'Buyer is happy with it', testable: false },
        ],
      }),
    ).toThrow(/vague-1/);
    try {
      createAcceptanceJob({
        id: 'acc-bad',
        jobRef: 'job-9',
        jobValueCents: 30_000,
        criteria: [{ id: 'vague-1', description: 'Feels high quality', testable: false }],
      });
      expect.unreachable();
    } catch (err) {
      expect(String(err)).toContain('vague-1');
      expect(String(err)).not.toContain('good-1');
    }
  });

  it('transitions are validated through the checklist states', () => {
    const job = makeJob();
    expect(job.state).toBe('CRITERIA_SET');
    expect(job.revisionRoundsUsed).toBe(0);
    expect(() => markDelivered(job)).toThrow(/CRITERIA_SET -> DELIVERED/);
    expect(() => transitionAcceptanceJob(job, 'ACCEPTED')).toThrow();
    const reviewed = jobUnderReview();
    expect(reviewed.state).toBe('UNDER_REVIEW');
    const accepted = transitionAcceptanceJob(reviewed, 'ACCEPTED');
    expect(accepted.state).toBe('ACCEPTED');
    expect(() => transitionAcceptanceJob(accepted, 'IN_PROGRESS')).toThrow();
  });

  it('exactly one structured revision round: the second request throws', () => {
    const reviewed = jobUnderReview();
    const revised = requestRevision(reviewed);
    expect(revised.state).toBe('REVISION_REQUESTED');
    expect(revised.revisionRoundsUsed).toBe(1);
    expect(() => requestRevision(revised)).toThrow(/revision rounds exhausted/);

    // Even after the revision is delivered and reviewed again, no second round.
    const secondReview = beginReview(markDelivered(startAcceptanceJob(revised)));
    expect(secondReview.revisionRoundsUsed).toBe(1);
    expect(() => requestRevision(secondReview)).toThrow(/revision rounds exhausted/);
    expect(() => transitionAcceptanceJob(secondReview, 'REVISION_REQUESTED')).toThrow(
      /revision rounds exhausted/,
    );
  });

  it('outcome record: canonical payload is stable, signed, and carries the fee basis', async () => {
    const job = jobUnderReview();
    const signer = async (m: string) => `0xsig:${m.length}`;
    const recordedAt = '2026-12-12T12:00:00.000Z';
    const a = await buildOutcomeRecord(job, 'accept', signer, recordedAt);
    const b = await buildOutcomeRecord(job, 'accept', signer, recordedAt);
    expect(canonicalOutcomePayload(a)).toBe(canonicalOutcomePayload(b));
    expect(a).toEqual(b);
    expect(a.signature).toBe(`0xsig:${canonicalOutcomePayload(a).length}`);
    expect(a.feeBasis).toBe('workflow regardless of verdict');
    expect(a.feeCents).toBe(1_200);
    expect(a.outcomeState).toBe('ACCEPTED');
    // The canonical payload is the fixed-order JSON, with no signature inside it.
    const parsed = JSON.parse(canonicalOutcomePayload(a)) as Record<string, unknown>;
    expect(Object.keys(parsed)).toEqual([
      'kind',
      'jobId',
      'jobRef',
      'verdict',
      'outcomeState',
      'criteria',
      'revisionRoundsUsed',
      'jobValueCents',
      'feeCents',
      'feeBasis',
      'recordedAt',
    ]);
    const unsigned = await buildOutcomeRecord(job, 'accept', undefined, recordedAt);
    expect(unsigned.signature).toBeNull();
    expect(canonicalOutcomePayload(unsigned)).toBe(canonicalOutcomePayload(a));
  });

  it('verdict does not change the fee: accept and reject cost the same', async () => {
    const job = jobUnderReview(30_000);
    const recordedAt = '2026-12-12T12:00:00.000Z';
    const accepted = await buildOutcomeRecord(job, 'accept', undefined, recordedAt);
    const rejected = await buildOutcomeRecord(job, 'reject', undefined, recordedAt);
    const revised = await buildOutcomeRecord(job, 'revise', undefined, recordedAt);
    expect(accepted.feeCents).toBe(1_200);
    expect(rejected.feeCents).toBe(accepted.feeCents);
    expect(revised.feeCents).toBe(accepted.feeCents);
    expect(rejected.feeBasis).toBe(accepted.feeBasis);
    expect(rejected.outcomeState).toBe('REJECTED');
    expect(revised.outcomeState).toBe('REVISION_REQUESTED');
  });
});
