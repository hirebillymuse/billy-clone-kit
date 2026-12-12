// tests/offers-continuity-rescue.test.ts
// Mechanism 6 (Monitored Succession Continuity) and mechanism 14
// (Emergency Rescue and Failover Retainer): the no-keys rule
// enforced in code, the heartbeat/escalation timeline, the
// transfer packet, failure-class coverage, the buyer notice
// script, and the reassignment payout guard riding the outbound
// money rule.

import { describe, expect, it } from 'vitest';
import {
  MONTHLY_CENTS,
  SETUP_CENTS,
  buildTransferPacket,
  createPlan,
  evaluateContinuity,
  heartbeat,
  type ContinuityPlan,
} from '../src/offers/continuity.js';
import {
  COVERED_FAILURES,
  RETAINER_MONTHLY_CENTS,
  UNCOVERED_FAILURES,
  buyerNoticeFor,
  closeUncovered,
  createRescueCase,
  isCovered,
  markReassigned,
  notifyBuyer,
  planReassignmentPayout,
  triageRescueCase,
} from '../src/offers/rescue.js';
import { assertCleanCopy } from '../src/offers/catalog.js';
import type { ConfirmedPaymentEntry } from '../src/ledger/agencyLedger.js';

const T0 = '2026-12-01T00:00:00.000Z';

function validPlanFields(): Record<string, unknown> {
  return {
    cloneWallet: '0x1111111111111111111111111111111111111111',
    successorContact: 'successor@example.com',
    instructionPacketRef: 'sha256:9f2c1ab4packetref',
    heartbeatIntervalDays: 7,
    createdAt: T0,
  };
}

describe('succession continuity pricing (mechanism 6)', () => {
  it('is $79 setup plus $5/month', () => {
    expect(SETUP_CENTS).toBe(7_900);
    expect(MONTHLY_CENTS).toBe(500);
  });
});

describe('continuity plan creation: the no-keys rule', () => {
  it('creates an ACTIVE plan from clean fields', () => {
    const plan = createPlan(validPlanFields());
    expect(plan.state).toBe('ACTIVE');
    expect(plan.cloneWallet).toBe('0x1111111111111111111111111111111111111111');
    expect(plan.successorContact).toBe('successor@example.com');
    expect(plan.instructionPacketRef).toBe('sha256:9f2c1ab4packetref');
    expect(plan.heartbeatIntervalDays).toBe(7);
    expect(plan.lastHeartbeatAt).toBe(T0);
    expect(plan.createdAt).toBe(T0);
  });

  it('rejects a seed-phrase-shaped value in any field', () => {
    const seedPhrase =
      'abandon ability able about above absent absorb abstract absurd abuse access accident';
    expect(() => createPlan({ ...validPlanFields(), successorContact: seedPhrase })).toThrow(
      /seed phrase/,
    );
    expect(() => createPlan({ ...validPlanFields(), instructionPacketRef: seedPhrase })).toThrow(
      /seed phrase/,
    );
  });

  it('rejects a privateKey field by name', () => {
    expect(() => createPlan({ ...validPlanFields(), privateKey: '0xdeadbeef' })).toThrow(/key material/);
  });

  it('rejects seed, mnemonic, secret, and password fields by name', () => {
    for (const key of ['seedPhrase', 'mnemonic', 'walletSecret', 'password', 'private_key']) {
      expect(() => createPlan({ ...validPlanFields(), [key]: 'x' }), key).toThrow(/key material/);
    }
  });

  it('rejects key material nested inside a sub-record', () => {
    expect(
      () => createPlan({ ...validPlanFields(), extra: { privateKey: '0xdeadbeef' } }),
    ).toThrow(/key material/);
  });
});

describe('continuity heartbeat and escalation timeline', () => {
  it('walks ACTIVE -> GRACE -> ESCALATED across intervals, and heartbeat resets to ACTIVE', () => {
    const plan: ContinuityPlan = createPlan(validPlanFields()); // 7-day interval, last heartbeat T0

    // 4 days missed: within one interval.
    expect(evaluateContinuity(plan, '2026-12-05T00:00:00.000Z').state).toBe('ACTIVE');
    // Exactly one interval: still ACTIVE.
    expect(evaluateContinuity(plan, '2026-12-08T00:00:00.000Z').state).toBe('ACTIVE');
    // 9 days missed: beyond one interval, within two.
    expect(evaluateContinuity(plan, '2026-12-10T00:00:00.000Z').state).toBe('GRACE');
    // Exactly two intervals: still GRACE.
    expect(evaluateContinuity(plan, '2026-12-15T00:00:00.000Z').state).toBe('GRACE');
    // 19 days missed: beyond two intervals, escalated with a record.
    const escalated = evaluateContinuity(plan, '2026-12-20T00:00:00.000Z');
    expect(escalated.state).toBe('ESCALATED');
    const escalation = escalated.events.find((e) => e.type === 'ESCALATED');
    expect(escalation).toBeDefined();
    expect(escalation!.at).toBe('2026-12-20T00:00:00.000Z');
    expect(escalation!.reason).toContain('two intervals');

    // A heartbeat check-in returns the plan to ACTIVE.
    const revived = heartbeat(plan, '2026-12-21T00:00:00.000Z');
    expect(revived.state).toBe('ACTIVE');
    expect(revived.lastHeartbeatAt).toBe('2026-12-21T00:00:00.000Z');
    expect(evaluateContinuity(plan, '2026-12-23T00:00:00.000Z').state).toBe('ACTIVE');
  });
});

describe('continuity transfer packet', () => {
  const entry: ConfirmedPaymentEntry = {
    jobRef: 'job-7',
    venue: 'test-venue',
    payer: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    grossCents: 5_000,
    refundedCents: 0,
    deliveryGateResult: 'PASS',
    paymentTxHash: '0xsettled',
    confirmedAt: T0,
  };

  it('contains the confirmed history and the registry-transfer checklist', () => {
    const plan = createPlan(validPlanFields());
    const packet = buildTransferPacket(plan, [entry], '2026-12-10T00:00:00.000Z');
    expect(packet.cloneWallet).toBe(plan.cloneWallet);
    expect(packet.confirmedPaymentHistory).toHaveLength(1);
    expect(packet.confirmedPaymentHistory[0].jobRef).toBe('job-7');
    expect(packet.registryTransferChecklist.length).toBeGreaterThan(0);
    expect(packet.planSummary.successorContact).toBe('successor@example.com');
    expect(packet.planSummary.state).toBe('ACTIVE');
  });

  it('contains no instruction contents and not even the packet ref', () => {
    const plan = createPlan(validPlanFields());
    const packet = buildTransferPacket(plan, [entry], '2026-12-10T00:00:00.000Z');
    const serialized = JSON.stringify(packet);
    expect(serialized).not.toContain(plan.instructionPacketRef);
    expect(serialized).not.toContain('instructionPacketRef');
    expect(serialized.toLowerCase()).not.toContain('seed');
    expect(serialized.toLowerCase()).not.toContain('privatekey');
  });
});

describe('rescue retainer pricing and failure classes (mechanism 14)', () => {
  it('is $29/month', () => {
    expect(RETAINER_MONTHLY_CENTS).toBe(2_900);
  });

  it('classifies covered vs uncovered failure classes', () => {
    expect(COVERED_FAILURES).toEqual([
      'missed_delivery_heartbeat',
      'execution_failure_reported',
      'partial_delivery_with_evidence',
    ]);
    expect(UNCOVERED_FAILURES).toEqual([
      'operator_key_loss',
      'venue_account_closure',
      'undisclosed_scope_change',
    ]);
    for (const failure of COVERED_FAILURES) expect(isCovered(failure)).toBe(true);
    for (const failure of UNCOVERED_FAILURES) expect(isCovered(failure)).toBe(false);
    expect(isCovered('something_else')).toBe(false);
  });

  it('an uncovered case closes as CLOSED_UNCOVERED at triage', () => {
    const rescueCase = createRescueCase({
      jobRef: 'job-9',
      failureClass: 'operator_key_loss',
      reportedAt: T0,
    });
    expect(rescueCase.state).toBe('REPORTED');
    expect(triageRescueCase(rescueCase, T0).state).toBe('CLOSED_UNCOVERED');
  });

  it('a covered case walks REPORTED -> TRIAGED -> BUYER_NOTIFIED -> REASSIGNED', () => {
    const rescueCase = createRescueCase({
      jobRef: 'job-10',
      failureClass: 'missed_delivery_heartbeat',
      reportedAt: T0,
    });
    expect(triageRescueCase(rescueCase, T0).state).toBe('TRIAGED');
    expect(notifyBuyer(rescueCase, T0).state).toBe('BUYER_NOTIFIED');
    expect(markReassigned(rescueCase, T0).state).toBe('REASSIGNED');
    expect(() => closeUncovered(rescueCase, T0)).toThrow();
  });
});

describe('rescue buyer notice', () => {
  it('renders the pre-agreed script with job ref, failure class, and remedy, and passes the copy guard', () => {
    const rescueCase = createRescueCase({
      jobRef: 'job-42',
      failureClass: 'execution_failure_reported',
      reportedAt: T0,
    });
    triageRescueCase(rescueCase, T0);
    notifyBuyer(rescueCase, T0);
    const notice = buyerNoticeFor(rescueCase);
    expect(notice).toContain('job-42');
    expect(notice).toContain('execution_failure_reported');
    expect(notice).toContain(rescueCase.remedy);
    expect(notice).not.toContain('{');
    expect(() => assertCleanCopy(notice, 'test notice')).not.toThrow();
  });
});

describe('reassignment payout guard', () => {
  it('a payout of less than what was collected passes the money rule', () => {
    const verdict = planReassignmentPayout({
      jobRef: 'job-1',
      failureClass: 'missed_delivery_heartbeat',
      collectedForJobCents: 10_000,
      payoutCents: 4_000,
    });
    expect(verdict.ok).toBe(true);
  });

  it('a payout equalling what was collected is refused', () => {
    const verdict = planReassignmentPayout({
      jobRef: 'job-1',
      failureClass: 'missed_delivery_heartbeat',
      collectedForJobCents: 10_000,
      payoutCents: 10_000,
    });
    expect(verdict.ok).toBe(false);
  });

  it('a payout exceeding what was collected is refused', () => {
    const verdict = planReassignmentPayout({
      jobRef: 'job-1',
      failureClass: 'missed_delivery_heartbeat',
      collectedForJobCents: 10_000,
      payoutCents: 12_000,
    });
    expect(verdict.ok).toBe(false);
  });

  it('an uncovered failure class is refused before any payout planning', () => {
    // This payout would pass the money rule on amounts alone; the
    // uncovered class must refuse it first.
    const verdict = planReassignmentPayout({
      jobRef: 'job-2',
      failureClass: 'venue_account_closure',
      collectedForJobCents: 10_000,
      payoutCents: 1_000,
    });
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) expect(verdict.reason).toContain('not covered');
  });
});
