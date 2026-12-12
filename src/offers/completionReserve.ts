// offers/completionReserve.ts
// ESCROWED COMPLETION RESERVE ADMINISTRATION (mechanism 24;
// catalog id 'completion_reserve_admin'). For selected jobs, the
// buyer funds the job price plus a 4% completion-reserve fee
// into the job escrow structure. Billy administers milestone
// evidence, reserve release, and rematching instructions, and
// earns the fee only on successful delivery.
//
// Pre-agreed buyer failure instructions are a PRECONDITION:
// fundReserve refuses a job that does not carry them, because
// what happens on failure must be settled before money moves,
// not negotiated after it.
//
// On a verified failure, unspent escrowed funds are applied
// under the buyer's pre-agreed instructions to a replacement
// provider. Billy never pays a refund from his own funds (the
// failure application record carries billyRefundCents: 0) and
// does not earn the success fee: feeEarned returns the fee only
// for a COMPLETED job.

import { assertPositiveCents, pctOfCents } from './types.js';

export const COMPLETION_RESERVE_OFFER_ID = 'completion_reserve_admin';
export const FEE_PCT = 4;

export type ReserveJobState =
  | 'FUNDED'
  | 'IN_PROGRESS'
  | 'MILESTONES_VERIFIED'
  | 'COMPLETED'
  | 'FAILED_VERIFIED';

export interface ReserveMilestone {
  id: string;
  /** Evidence the agent read itself for this milestone. Null
   *  until verified; a milestone cannot be verified without one. */
  evidenceRef: string | null;
}

export interface ReserveFailureApplication {
  applyTo: 'replacement_provider_per_buyer_instructions';
  /** Always 0: Billy never pays a refund from his own funds. */
  billyRefundCents: 0;
}

export interface ReserveJob {
  jobRef: string;
  jobValueCents: number;
  /** The buyer-paid administration fee: 4% of job value,
   *  floored. Recognized only on successful delivery. */
  feeCents: number;
  state: ReserveJobState;
  milestones: ReserveMilestone[];
  /** The buyer's pre-agreed instructions for a verified
   *  failure. Non-empty is a precondition of funding. */
  buyerFailureInstructions: string;
  /** Fee actually earned: feeCents on COMPLETED, else 0. */
  feeEarnedCents: number;
  failureApplication: ReserveFailureApplication | null;
}

/** Fund a reserve job. Refuses when the buyer's pre-agreed
 *  failure instructions are missing or empty. Milestones may be
 *  given as ids or as milestone records; either way they start
 *  unevidenced. */
export function fundReserve(input: {
  jobRef: string;
  jobValueCents: number;
  milestones: readonly (string | ReserveMilestone)[];
  buyerFailureInstructions: string;
}): ReserveJob {
  if (!input.jobRef) throw new Error('jobRef is required');
  assertPositiveCents(input.jobValueCents, 'jobValueCents');
  if (!input.buyerFailureInstructions || input.buyerFailureInstructions.trim().length === 0) {
    throw new Error('buyer failure instructions are required before a reserve can be funded');
  }
  if (input.milestones.length === 0) throw new Error('a reserve job needs at least one milestone');
  const milestones: ReserveMilestone[] = input.milestones.map((m) =>
    typeof m === 'string' ? { id: m, evidenceRef: null } : { id: m.id, evidenceRef: null },
  );
  for (const m of milestones) {
    if (!m.id) throw new Error('every milestone needs an id');
  }
  return {
    jobRef: input.jobRef,
    jobValueCents: input.jobValueCents,
    feeCents: pctOfCents(input.jobValueCents, FEE_PCT),
    state: 'FUNDED',
    milestones,
    buyerFailureInstructions: input.buyerFailureInstructions,
    feeEarnedCents: 0,
    failureApplication: null,
  };
}

/** Move a funded job into progress. */
export function startJob(job: ReserveJob): ReserveJob {
  if (job.state !== 'FUNDED') throw new Error(`only a FUNDED reserve job can start (job is ${job.state})`);
  job.state = 'IN_PROGRESS';
  return job;
}

/** Verify one milestone against an evidence ref. Refuses without
 *  an evidence ref and for an unknown milestone. When every
 *  milestone carries evidence, the job advances to
 *  MILESTONES_VERIFIED. */
export function verifyMilestone(job: ReserveJob, milestoneId: string, evidenceRef: string): ReserveJob {
  if (!evidenceRef || evidenceRef.trim().length === 0) {
    throw new Error('milestone verification requires an evidence ref');
  }
  if (job.state === 'COMPLETED' || job.state === 'FAILED_VERIFIED') {
    throw new Error(`a ${job.state} reserve job takes no further milestone evidence`);
  }
  const milestone = job.milestones.find((m) => m.id === milestoneId);
  if (!milestone) throw new Error(`unknown milestone: ${milestoneId}`);
  milestone.evidenceRef = evidenceRef;
  if (job.state === 'FUNDED') job.state = 'IN_PROGRESS';
  if (job.milestones.every((m) => m.evidenceRef !== null)) {
    job.state = 'MILESTONES_VERIFIED';
  }
  return job;
}

/** Complete a job: only from MILESTONES_VERIFIED, with every
 *  milestone evidenced. This is the only transition that earns
 *  the fee. */
export function completeJob(job: ReserveJob): ReserveJob {
  if (job.state !== 'MILESTONES_VERIFIED' || !job.milestones.every((m) => m.evidenceRef !== null)) {
    throw new Error(`only a MILESTONES_VERIFIED job with all milestones evidenced can complete (job is ${job.state})`);
  }
  job.state = 'COMPLETED';
  job.feeEarnedCents = job.feeCents;
  return job;
}

/** Record a verified failure. The fee is not earned, and the
 *  unspent escrowed funds are applied to a replacement provider
 *  under the buyer's pre-agreed instructions -- Billy never pays
 *  a refund from his own funds. */
export function failJob(job: ReserveJob): { job: ReserveJob; application: ReserveFailureApplication } {
  if (job.state === 'COMPLETED' || job.state === 'FAILED_VERIFIED') {
    throw new Error(`a ${job.state} reserve job cannot be failed`);
  }
  job.state = 'FAILED_VERIFIED';
  job.feeEarnedCents = 0;
  const application: ReserveFailureApplication = {
    applyTo: 'replacement_provider_per_buyer_instructions',
    billyRefundCents: 0,
  };
  job.failureApplication = application;
  return { job, application };
}

/** The fee-recognition rule: the fee is earned only on a
 *  COMPLETED job; every other state earns 0. */
export function feeEarned(job: ReserveJob): number {
  return job.state === 'COMPLETED' ? job.feeCents : 0;
}
