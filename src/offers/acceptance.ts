// offers/acceptance.ts
// Independent Acceptance Management (catalog mechanism 21, offer
// id 'acceptance_management'): 4% of job value, $10 minimum.
//
// Billy turns a job brief into testable acceptance criteria, runs
// the delivery checklist, manages exactly ONE structured revision
// round, and issues a signed accept / revise / reject record.
//
// Honesty rules baked in:
//  - criteria must be testable before a job can open -- vague
//    criteria are rejected by id at creation, never discovered
//    after delivery;
//  - there is exactly one revision round: a second request throws;
//  - the fee is earned for the management workflow whether the
//    deliverable passes or fails (feeBasis), so the verdict is
//    never bought -- accept and reject records carry the same fee
//    for the same job value.

import type { SignMessage } from '../chain/ports.js';
import { assertPositiveCents, pctOfCents } from './types.js';

export const ACCEPTANCE_OFFER_ID = 'acceptance_management';
export const FEE_PCT = 4;
export const MIN_FEE_CENTS = 1_000;
export const FEE_BASIS = 'workflow regardless of verdict';
export const MAX_REVISION_ROUNDS = 1;

/** The acceptance fee for one job, in cents: 4% of job value,
 *  floored, with the $10 minimum binding on small jobs. The fee
 *  does not depend on the verdict. */
export function acceptanceFeeCents(jobValueCents: number): number {
  assertPositiveCents(jobValueCents, 'job value');
  return Math.max(pctOfCents(jobValueCents, FEE_PCT), MIN_FEE_CENTS);
}

export interface AcceptanceCriterion {
  id: string;
  description: string;
  /** True only when the criterion can be checked against a
   *  measurable outcome. Untestable criteria cannot open a job. */
  testable: boolean;
}

export type AcceptanceJobState =
  | 'CRITERIA_SET'
  | 'IN_PROGRESS'
  | 'DELIVERED'
  | 'UNDER_REVIEW'
  | 'REVISION_REQUESTED'
  | 'ACCEPTED'
  | 'REJECTED';

export interface AcceptanceJob {
  id: string;
  jobRef: string;
  /** The job's value, cents: the base the acceptance fee is taken on. */
  jobValueCents: number;
  criteria: AcceptanceCriterion[];
  state: AcceptanceJobState;
  revisionRoundsUsed: number;
}

export interface CreateAcceptanceJobInput {
  id: string;
  jobRef: string;
  jobValueCents: number;
  criteria: AcceptanceCriterion[];
}

/** Open an acceptance job in CRITERIA_SET. Throws, listing the
 *  offending criteria ids, when any criterion is not testable. */
export function createAcceptanceJob(input: CreateAcceptanceJobInput): AcceptanceJob {
  if (!input.id) throw new Error('acceptance job id is required');
  if (!input.jobRef) throw new Error('acceptance job jobRef is required');
  assertPositiveCents(input.jobValueCents, 'job value');
  if (!Array.isArray(input.criteria) || input.criteria.length === 0) {
    throw new Error('acceptance job requires at least one criterion');
  }
  const untestable = input.criteria
    .filter((c) => c.testable !== true)
    .map((c) => c.id);
  if (untestable.length > 0) {
    throw new Error(`untestable acceptance criteria: ${untestable.join(', ')}`);
  }
  return {
    id: input.id,
    jobRef: input.jobRef,
    jobValueCents: input.jobValueCents,
    criteria: input.criteria.map((c) => ({ ...c })),
    state: 'CRITERIA_SET',
    revisionRoundsUsed: 0,
  };
}

// The checklist state machine. Every move goes through
// transitionAcceptanceJob, so no caller can skip a state or
// resurrect a closed job.
const ALLOWED_TRANSITIONS: Readonly<Record<AcceptanceJobState, readonly AcceptanceJobState[]>> = {
  CRITERIA_SET: ['IN_PROGRESS'],
  IN_PROGRESS: ['DELIVERED'],
  DELIVERED: ['UNDER_REVIEW'],
  UNDER_REVIEW: ['REVISION_REQUESTED', 'ACCEPTED', 'REJECTED'],
  REVISION_REQUESTED: ['IN_PROGRESS'],
  ACCEPTED: [],
  REJECTED: [],
};

/** Move a job to a new state, validating the transition. A move to
 *  REVISION_REQUESTED is the one structured revision round and
 *  goes through requestRevision's round check. Returns a new job;
 *  the original is left unchanged. */
export function transitionAcceptanceJob(
  job: AcceptanceJob,
  to: AcceptanceJobState,
): AcceptanceJob {
  if (!ALLOWED_TRANSITIONS[job.state].includes(to)) {
    throw new Error(`invalid acceptance transition: ${job.state} -> ${to}`);
  }
  if (to === 'REVISION_REQUESTED') return requestRevision(job);
  return { ...job, criteria: job.criteria.map((c) => ({ ...c })), state: to };
}

export function startAcceptanceJob(job: AcceptanceJob): AcceptanceJob {
  return transitionAcceptanceJob(job, 'IN_PROGRESS');
}

export function markDelivered(job: AcceptanceJob): AcceptanceJob {
  return transitionAcceptanceJob(job, 'DELIVERED');
}

export function beginReview(job: AcceptanceJob): AcceptanceJob {
  return transitionAcceptanceJob(job, 'UNDER_REVIEW');
}

/** Request the one structured revision round. Works exactly once:
 *  the job moves to REVISION_REQUESTED with revisionRoundsUsed 1,
 *  and any second request throws. */
export function requestRevision(job: AcceptanceJob): AcceptanceJob {
  if (job.revisionRoundsUsed >= MAX_REVISION_ROUNDS) {
    throw new Error(
      `revision rounds exhausted for acceptance job ${job.id}: only one structured revision round is included`,
    );
  }
  if (job.state !== 'UNDER_REVIEW' && job.state !== 'REVISION_REQUESTED') {
    // A revision is requested from review; from REVISION_REQUESTED
    // itself the round is already open (and the check above has
    // already thrown for a job that used its round to get there).
    throw new Error(`invalid acceptance transition: ${job.state} -> REVISION_REQUESTED`);
  }
  if (job.state === 'REVISION_REQUESTED') {
    throw new Error(
      `revision rounds exhausted for acceptance job ${job.id}: only one structured revision round is included`,
    );
  }
  return {
    ...job,
    criteria: job.criteria.map((c) => ({ ...c })),
    state: 'REVISION_REQUESTED',
    revisionRoundsUsed: job.revisionRoundsUsed + 1,
  };
}

export type AcceptanceVerdict = 'accept' | 'revise' | 'reject';

const VERDICT_STATE: Readonly<Record<AcceptanceVerdict, AcceptanceJobState>> = {
  accept: 'ACCEPTED',
  revise: 'REVISION_REQUESTED',
  reject: 'REJECTED',
};

export interface AcceptanceOutcomeRecord {
  kind: 'billy-acceptance-outcome';
  jobId: string;
  jobRef: string;
  verdict: AcceptanceVerdict;
  /** The job state this verdict lands in. */
  outcomeState: AcceptanceJobState;
  criteria: AcceptanceCriterion[];
  revisionRoundsUsed: number;
  jobValueCents: number;
  /** acceptanceFeeCents(jobValueCents) -- the same for every verdict. */
  feeCents: number;
  /** Why the fee is what it is: earned for the workflow itself. */
  feeBasis: string;
  recordedAt: string;
  signature: string | null;
}

export function canonicalOutcomePayload(
  r: Omit<AcceptanceOutcomeRecord, 'signature'>,
): string {
  // Fixed field order: the signature covers exactly this string.
  return JSON.stringify({
    kind: r.kind,
    jobId: r.jobId,
    jobRef: r.jobRef,
    verdict: r.verdict,
    outcomeState: r.outcomeState,
    criteria: r.criteria,
    revisionRoundsUsed: r.revisionRoundsUsed,
    jobValueCents: r.jobValueCents,
    feeCents: r.feeCents,
    feeBasis: r.feeBasis,
    recordedAt: r.recordedAt,
  });
}

/** Build (and, when a signer is given, sign) the outcome record
 *  for a job. The fee is computed from the job value alone, so an
 *  accept and a reject on the same job carry the identical fee. */
export async function buildOutcomeRecord(
  job: AcceptanceJob,
  verdict: AcceptanceVerdict,
  signMessage?: SignMessage,
  recordedAt?: string,
): Promise<AcceptanceOutcomeRecord> {
  const unsigned: Omit<AcceptanceOutcomeRecord, 'signature'> = {
    kind: 'billy-acceptance-outcome',
    jobId: job.id,
    jobRef: job.jobRef,
    verdict,
    outcomeState: VERDICT_STATE[verdict],
    criteria: job.criteria.map((c) => ({ ...c })),
    revisionRoundsUsed: job.revisionRoundsUsed,
    jobValueCents: job.jobValueCents,
    feeCents: acceptanceFeeCents(job.jobValueCents),
    feeBasis: FEE_BASIS,
    recordedAt: recordedAt ?? new Date().toISOString(),
  };
  const signature = signMessage
    ? await signMessage(canonicalOutcomePayload(unsigned))
    : null;
  return { ...unsigned, signature };
}
