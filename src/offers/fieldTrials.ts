// offers/fieldTrials.ts
// FLEET FIELD TRIALS AS A SERVICE (mechanism 19; catalog offer
// 'field_trials').
//
// Vendors pay for disclosed, opt-in product trials across a cohort
// of clones: designed tasks, structured results, an aggregate
// report. Billy keeps 30% of the COLLECTED trial budget; the
// remaining 70% is the participant pool for participating clones
// and trial costs.
//
// Money rule, enforced in code, not just in copy: clones are
// payable ONLY from budget already collected. A trial with no
// collected-budget tx hash splits nothing and pays nothing -- the
// same received-first rule as treasury/treasuryPolicy.ts.
//
// Participation is not an endorsement, and endorsements are not
// sold: the aggregate report carries that as an explicit field,
// and the report contains aggregates only -- no per-clone results,
// no notes, nothing a vendor could quote as a public endorsement.

import { assertCleanCopy } from './catalog.js';
import { assertPositiveCents, pctOfCents } from './types.js';

export const FIELD_TRIALS_OFFER_ID = 'field_trials';

/** Billy's share of the collected trial budget, percent. */
export const BILLY_SHARE_PCT = 30;

/** The fixed cohort menu. Other sizes are rejected, never rounded
 *  to the nearest menu entry. */
export const COHORT_SIZES = [5, 10, 25] as const;
export type CohortSize = (typeof COHORT_SIZES)[number];

export type TrialState = 'PROPOSED' | 'FUNDED' | 'RUNNING' | 'REPORTED';

export interface TrialConsent {
  cloneWallet: string;
  /** ISO timestamp of the clone's opt-in. */
  optedInAt: string;
}

export interface Trial {
  id: string;
  vendorRef: string;
  budgetCents: number;
  /** Tx hash of the collected vendor budget. Null until funded:
   *  no hash, no collected budget, no split, no payouts. */
  budgetCollectedTxHash: string | null;
  cohortSize: CohortSize;
  state: TrialState;
  consents: TrialConsent[];
}

export function isCohortSize(value: number): value is CohortSize {
  return (COHORT_SIZES as readonly number[]).includes(value);
}

export function createTrial(input: {
  id: string;
  vendorRef: string;
  budgetCents: number;
  cohortSize: number;
  consents?: TrialConsent[];
}): Trial {
  if (!input.id) throw new Error('trial id is required');
  if (!input.vendorRef) throw new Error('trial vendorRef is required');
  assertPositiveCents(input.budgetCents, 'trial budget');
  if (!isCohortSize(input.cohortSize)) {
    throw new Error(
      `cohort size must be one of the fixed menu (${COHORT_SIZES.join(', ')}); got ${input.cohortSize}`,
    );
  }
  const consents = input.consents ?? [];
  if (consents.length > input.cohortSize) {
    throw new Error('consents cannot exceed the cohort size');
  }
  for (const consent of consents) {
    if (!consent.cloneWallet) throw new Error('consent cloneWallet is required');
    if (!consent.optedInAt) throw new Error('consent optedInAt is required');
  }
  return {
    id: input.id,
    vendorRef: input.vendorRef,
    budgetCents: input.budgetCents,
    budgetCollectedTxHash: null,
    cohortSize: input.cohortSize,
    state: 'PROPOSED',
    consents: [...consents],
  };
}

/** Record the collected vendor budget. A tx hash is required --
 *  a vendor promise, invoice, or screenshot funds nothing. Only a
 *  funded trial may move to RUNNING. */
export function fundTrial(trial: Trial, budgetCollectedTxHash: string): Trial {
  if (!budgetCollectedTxHash) {
    throw new Error('fundTrial requires a budget-collected tx hash');
  }
  return { ...trial, budgetCollectedTxHash, state: 'FUNDED' };
}

/** Move a funded trial to RUNNING. Refuses until funded. */
export function startTrial(trial: Trial): Trial {
  if (!trial.budgetCollectedTxHash || trial.state === 'PROPOSED') {
    throw new Error('trial cannot run before its budget is collected (fundTrial first)');
  }
  return { ...trial, state: 'RUNNING' };
}

/** The budget actually collected for this trial, in cents: the
 *  full budget once its tx hash is on record, zero before. */
export function collectedBudgetCents(trial: Trial): number {
  return trial.budgetCollectedTxHash ? trial.budgetCents : 0;
}

/** The payable-from-collected guard: an amount is payable only
 *  when a collected budget exists and the amount does not exceed
 *  it. Every participant payout passes through here first. */
export function assertPayableFromCollected(trial: Trial, amountCents: number): true {
  assertPositiveCents(amountCents, 'payout amount');
  const collected = collectedBudgetCents(trial);
  if (collected <= 0) {
    throw new Error('nothing is payable before the trial budget is collected');
  }
  if (amountCents > collected) {
    throw new Error(
      `payout of ${amountCents} exceeds the collected budget of ${collected}`,
    );
  }
  return true;
}

export interface TrialBudgetSplit {
  billyCents: number;
  participantPoolCents: number;
  /** Each consenting clone's equal share of the participant pool,
   *  floored. Zero when no clone has consented. */
  perCloneShareCents: number;
  /** Alias of perCloneShareCents, in the plan's wording. */
  perCloneShare: number;
}

/** Split a collected trial budget: 30% to Billy, 70% to the
 *  participant pool. Refuses until the budget is funded -- there
 *  is no split of money that has not been collected. */
export function splitBudget(trial: Trial): TrialBudgetSplit {
  if (!trial.budgetCollectedTxHash) {
    throw new Error('splitBudget refuses until the trial budget is funded');
  }
  const billyCents = pctOfCents(trial.budgetCents, BILLY_SHARE_PCT);
  const participantPoolCents = trial.budgetCents - billyCents;
  const perCloneShareCents =
    trial.consents.length > 0
      ? Math.floor(participantPoolCents / trial.consents.length)
      : 0;
  return {
    billyCents,
    participantPoolCents,
    perCloneShareCents,
    perCloneShare: perCloneShareCents,
  };
}

export interface TrialResult {
  cloneWallet: string;
  taskId: string;
  score: number;
  notes: string;
}

export interface TaskAggregate {
  taskId: string;
  resultCount: number;
  completionCount: number;
  meanScore: number;
}

export interface TrialReport {
  trialId: string;
  vendorRef: string;
  cohortSize: CohortSize;
  participantCount: number;
  resultCount: number;
  completionCount: number;
  completedCount: number;
  meanScore: number;
  perTask: TaskAggregate[];
  /** Participation is not an endorsement, stated as data so no
   *  downstream surface can drop it. Public reviews and
   *  endorsements are not sold. */
  endorsement: 'none -- participation is not an endorsement';
}

function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

/** Build the vendor's aggregate report. Aggregates only: mean
 *  score, completion count, and per-task aggregates. Individual
 *  clone wallets, individual scores, and free-text notes are
 *  inputs to the aggregates and never appear in the report. */
export function buildTrialReport(trial: Trial, results: TrialResult[]): TrialReport {
  const byTask = new Map<string, number[]>();
  for (const result of results) {
    const scores = byTask.get(result.taskId) ?? [];
    scores.push(result.score);
    byTask.set(result.taskId, scores);
  }
  const perTask: TaskAggregate[] = [...byTask.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([taskId, scores]) => ({
      taskId,
      resultCount: scores.length,
      completionCount: scores.length,
      meanScore: mean(scores),
    }));
  return {
    trialId: trial.id,
    vendorRef: trial.vendorRef,
    cohortSize: trial.cohortSize,
    participantCount: trial.consents.length,
    resultCount: results.length,
    completionCount: results.length,
    completedCount: results.length,
    meanScore: mean(results.map((r) => r.score)),
    perTask,
    endorsement: 'none -- participation is not an endorsement',
  };
}

assertCleanCopy('Public reviews and endorsements are not sold.', 'fieldTrials note');
