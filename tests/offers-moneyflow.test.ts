// tests/offers-moneyflow.test.ts
// Money-flow rules for mechanisms 15, 18, and 24: the Same-Day
// Settlement Rail (pending evidence never pays out; a cleared
// read pays 94/6 the same day), the Capacity Options Desk (8%
// premium, 25/75 split only after collection, exercise credits
// the premium and expiry does not), and Completion Reserve
// Administration (the 4% fee is earned only on success; failure
// earns 0 and Billy refunds 0 from his own funds).

import { describe, expect, it } from 'vitest';
import { assertCleanCopy } from '../src/offers/catalog.js';
import {
  SETTLEMENT_RAIL_DISCLOSURE,
  createSettlementRailJob,
  markFunds,
  payoutInstruction,
  type FundsEvidenceKind,
} from '../src/offers/settlementRail.js';
import {
  createCapacityCalendar,
  createOption,
  exercise,
  expire,
  markPremiumCollected,
  publishWindow,
  splitPremium,
} from '../src/offers/capacityOptions.js';
import {
  completeJob,
  failJob,
  feeEarned,
  fundReserve,
  verifyMilestone,
} from '../src/offers/completionReserve.js';

describe('same-day settlement rail (mechanism 18)', () => {
  const pendingKinds: FundsEvidenceKind[] = ['screenshot', 'pending_transfer', 'venue_promise'];

  it('screenshot / pending transfer / venue promise never reach CLEARED and never pay out', () => {
    for (const kind of pendingKinds) {
      const job = createSettlementRailJob(`job-${kind}`, 30_000);
      markFunds(job, { kind, amountCents: 30_000, txHash: '0xnotcleared' });
      expect(job.state).toBe('FUNDS_PENDING');
      expect(job.receivedCents).toBe(0);
      expect(job.txHash).toBeNull();
      expect(() => payoutInstruction(job)).toThrow();
    }
  });

  it('payoutInstruction throws before CLEARED (fresh job, no evidence at all)', () => {
    const job = createSettlementRailJob('job-fresh', 30_000);
    expect(job.state).toBe('AWAITING_FUNDS');
    expect(() => payoutInstruction(job)).toThrow();
  });

  it('a cleared read short of the full price, or without a tx hash, does not clear', () => {
    const short = createSettlementRailJob('job-short', 30_000);
    markFunds(short, { kind: 'cleared_chain_read', amountCents: 29_999, txHash: '0xabc' });
    expect(short.state).toBe('FUNDS_PENDING');
    expect(() => payoutInstruction(short)).toThrow();

    const noHash = createSettlementRailJob('job-nohash', 30_000);
    markFunds(noHash, { kind: 'cleared_chain_read', amountCents: 30_000 });
    expect(noHash.state).toBe('FUNDS_PENDING');
    expect(() => payoutInstruction(noHash)).toThrow();
  });

  it('a full cleared chain read reaches payout with the exact 94/6 split on 30000 cents', () => {
    const job = createSettlementRailJob('job-cleared', 30_000);
    markFunds(job, { kind: 'cleared_chain_read', amountCents: 30_000, txHash: '0xcleared' });
    expect(job.state).toBe('CLEARED');
    // payoutInstruction internally runs evaluateOutboundMoneyRule
    // (received 30000 > payout 28200) and throws if it refuses, so
    // a returned instruction is proof the money rule passed.
    const instruction = payoutInstruction(job);
    expect(instruction.feeCents).toBe(1_800);
    expect(instruction.payoutCents).toBe(28_200);
    expect(instruction.dueAt).toBe('same-day');
    expect(instruction.net90Applies).toBe(false);
    expect(instruction.reconciliation).toEqual({
      jobRef: 'job-cleared',
      receivedCents: 30_000,
      feeCents: 1_800,
      payoutCents: 28_200,
      txHash: '0xcleared',
    });
  });

  it('the disclosure states this is not factoring and not an advance, and passes the copy guard', () => {
    expect(SETTLEMENT_RAIL_DISCLOSURE).toContain('not factoring and not an advance');
    expect(SETTLEMENT_RAIL_DISCLOSURE).toContain('never trigger a payout');
    expect(() => assertCleanCopy(SETTLEMENT_RAIL_DISCLOSURE, 'test disclosure')).not.toThrow();
  });
});

describe('capacity options desk (mechanism 15)', () => {
  const window = { startsAt: '2027-01-01T00:00:00.000Z', endsAt: '2027-01-08T00:00:00.000Z', capacityJobs: 3 };

  function openOption() {
    const calendar = createCapacityCalendar('0xclone', 'writing');
    const windowRef = publishWindow(calendar, window);
    return createOption({
      id: 'opt-1',
      buyerRef: 'buyer-1',
      cloneWallet: '0xclone',
      serviceClass: 'writing',
      windowRef,
      windowEndsAt: window.endsAt,
      reservedValueCents: 100_000,
    });
  }

  it('publishWindow validates end after start and capacity at least 1', () => {
    const calendar = createCapacityCalendar('0xclone', 'writing');
    expect(() => publishWindow(calendar, { ...window, endsAt: window.startsAt })).toThrow();
    expect(() => publishWindow(calendar, { ...window, capacityJobs: 0 })).toThrow();
    expect(publishWindow(calendar, window)).toBe('0');
    expect(calendar.windows).toHaveLength(1);
  });

  it('premium math on 100000 reserved: premium 8000, billy 2000, clone 6000', () => {
    const option = openOption();
    expect(option.premiumCents).toBe(8_000);
    markPremiumCollected(option, '0xpremium');
    expect(splitPremium(option)).toEqual({ ok: true, billyCents: 2_000, cloneCents: 6_000 });
  });

  it('splitPremium is refused before the premium is collected', () => {
    const option = openOption();
    expect(option.premiumCollectedTxHash).toBeNull();
    const split = splitPremium(option);
    expect(split.ok).toBe(false);
  });

  it('exercise before the window end credits the premium toward the job', () => {
    const option = openOption();
    const result = exercise(option, '2027-01-02T00:00:00.000Z');
    expect(option.state).toBe('EXERCISED');
    expect(result.creditedCents).toBe(8_000);
    expect(option.creditedCents).toBe(8_000);
  });

  it('expiry after the window end credits nothing and Billy refunds nothing', () => {
    const option = openOption();
    const result = expire(option, '2027-01-09T00:00:00.000Z');
    expect(option.state).toBe('EXPIRED');
    expect(result.creditedCents).toBe(0);
    expect(result.billyRefundCents).toBe(0);
    expect(option.creditedCents).toBe(0);
  });
});

describe('completion reserve administration (mechanism 24)', () => {
  function fundedJob() {
    return fundReserve({
      jobRef: 'reserve-1',
      jobValueCents: 50_000,
      milestones: ['m1', 'm2'],
      buyerFailureInstructions: 'Apply unspent escrowed funds to a replacement provider.',
    });
  }

  it('funding without buyer failure instructions is refused', () => {
    expect(() =>
      fundReserve({ jobRef: 'reserve-x', jobValueCents: 50_000, milestones: ['m1'], buyerFailureInstructions: '' }),
    ).toThrow();
    expect(() =>
      fundReserve({ jobRef: 'reserve-x', jobValueCents: 50_000, milestones: ['m1'], buyerFailureInstructions: '   ' }),
    ).toThrow();
  });

  it('the fee is 4% of job value and is earned only on COMPLETED', () => {
    const job = fundedJob();
    expect(job.feeCents).toBe(2_000);
    expect(feeEarned(job)).toBe(0);
    verifyMilestone(job, 'm1', 'evidence://m1');
    expect(job.state).toBe('IN_PROGRESS');
    expect(feeEarned(job)).toBe(0);
    verifyMilestone(job, 'm2', 'evidence://m2');
    expect(job.state).toBe('MILESTONES_VERIFIED');
    expect(feeEarned(job)).toBe(0);
    expect(() => completeJob(fundedJob())).toThrow(); // not verified yet
    completeJob(job);
    expect(job.state).toBe('COMPLETED');
    expect(job.feeEarnedCents).toBe(2_000);
    expect(feeEarned(job)).toBe(2_000);
  });

  it('a milestone without an evidence ref is refused', () => {
    const job = fundedJob();
    expect(() => verifyMilestone(job, 'm1', '')).toThrow();
    expect(job.milestones[0].evidenceRef).toBeNull();
  });

  it('verified failure earns fee 0 and Billy refunds 0 from his own funds', () => {
    const job = fundedJob();
    verifyMilestone(job, 'm1', 'evidence://m1');
    const { application } = failJob(job);
    expect(job.state).toBe('FAILED_VERIFIED');
    expect(job.feeEarnedCents).toBe(0);
    expect(feeEarned(job)).toBe(0);
    expect(application).toEqual({
      applyTo: 'replacement_provider_per_buyer_instructions',
      billyRefundCents: 0,
    });
    expect(job.failureApplication?.billyRefundCents).toBe(0);
  });
});
