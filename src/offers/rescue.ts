// offers/rescue.ts
// Emergency Rescue and Failover Retainer (mechanism 14;
// offers/catalog.ts). $29/month: standby operations cover -- on a
// covered failure Billy triages, preserves the evidence trail,
// notifies the buyer under a pre-agreed script, and completes or
// reassigns the eligible work.
//
// Money law for this offer, stated in the catalog copy and held
// here in code: replacement payments come only from funds already
// collected for that job and never exceed them. Reassignment
// payouts route through the outbound money rule in
// treasury/treasuryPolicy.ts (received-first, received-more), so
// a payout at or above what was collected for the job is refused
// by construction, not by reviewer discretion.

import { assertCleanCopy, offerById } from './catalog.js';
import { assertNonNegativeCents } from './types.js';
import {
  centsToMicro,
  evaluateOutboundMoneyRule,
} from '../treasury/treasuryPolicy.js';

export const RESCUE_OFFER_ID = 'rescue_retainer';
export const RETAINER_MONTHLY_CENTS = 2_900; // $29/month

// The catalog is the price source alongside the registry; fail at
// load if this module's constants ever drift from it.
{
  const offer = offerById(RESCUE_OFFER_ID);
  if (offer.priceCents !== RETAINER_MONTHLY_CENTS || offer.monthlyCents !== RETAINER_MONTHLY_CENTS) {
    throw new Error('rescue retainer price drift against the offers catalog');
  }
}

// ------------------------------------------------------------------
// FAILURE CLASSES. The retainer covers operational failures Billy
// can evidence and remedy. It does not cover failures of the
// operator's own custody or undisclosed changes of scope -- those
// close as uncovered, before any payout is ever planned.
// ------------------------------------------------------------------
export const COVERED_FAILURES = [
  'missed_delivery_heartbeat',
  'execution_failure_reported',
  'partial_delivery_with_evidence',
] as const;

export const UNCOVERED_FAILURES = [
  'operator_key_loss',
  'venue_account_closure',
  'undisclosed_scope_change',
] as const;

export type CoveredFailure = (typeof COVERED_FAILURES)[number];
export type UncoveredFailure = (typeof UNCOVERED_FAILURES)[number];
export type FailureClass = CoveredFailure | UncoveredFailure;

export function isCovered(failureClass: string): boolean {
  return (COVERED_FAILURES as readonly string[]).includes(failureClass);
}

export function isUncovered(failureClass: string): boolean {
  return (UNCOVERED_FAILURES as readonly string[]).includes(failureClass);
}

// ------------------------------------------------------------------
// THE RESCUE CASE STATE MACHINE.
//   REPORTED -> TRIAGED -> BUYER_NOTIFIED ->
//     (COMPLETED_BY_BILLY | REASSIGNED | CLOSED_UNCOVERED)
// An uncovered failure class closes as CLOSED_UNCOVERED at triage
// and never reaches the buyer-notice or payout steps.
// ------------------------------------------------------------------
export type RescueCaseState =
  | 'REPORTED'
  | 'TRIAGED'
  | 'BUYER_NOTIFIED'
  | 'COMPLETED_BY_BILLY'
  | 'REASSIGNED'
  | 'CLOSED_UNCOVERED';

export const RESCUE_TERMINAL_STATES: readonly RescueCaseState[] = [
  'COMPLETED_BY_BILLY',
  'REASSIGNED',
  'CLOSED_UNCOVERED',
];

export interface RescueCaseEvent {
  type: 'REPORTED' | 'TRIAGED' | 'BUYER_NOTIFIED' | RescueCaseState;
  reason: string;
  /** ISO timestamp. */
  at: string;
}

export interface RescueCase {
  jobRef: string;
  failureClass: FailureClass;
  state: RescueCaseState;
  /** The remedy named in the buyer notice. */
  remedy: string;
  /** ISO timestamp the failure was reported. */
  reportedAt: string;
  events: RescueCaseEvent[];
}

const COVERED_REMEDY =
  'completion or reassignment of the eligible work, paid only from funds already collected for this job';
const UNCOVERED_REMEDY =
  'no rescue cover applies to this failure class; the case is closed as uncovered';

export function createRescueCase(input: {
  jobRef: string;
  failureClass: FailureClass;
  reportedAt?: string;
  remedy?: string;
}): RescueCase {
  if (!input.jobRef || input.jobRef.trim() === '') {
    throw new Error('rescue case requires a jobRef');
  }
  if (!isCovered(input.failureClass) && !isUncovered(input.failureClass)) {
    throw new Error(`unknown rescue failure class: ${input.failureClass}`);
  }
  const reportedAt = input.reportedAt ?? new Date().toISOString();
  if (Number.isNaN(Date.parse(reportedAt))) {
    throw new Error('rescue case reportedAt must be an ISO timestamp string');
  }
  return {
    jobRef: input.jobRef,
    failureClass: input.failureClass,
    state: 'REPORTED',
    remedy: input.remedy ?? (isCovered(input.failureClass) ? COVERED_REMEDY : UNCOVERED_REMEDY),
    reportedAt,
    events: [{ type: 'REPORTED', reason: `failure reported: ${input.failureClass}`, at: reportedAt }],
  };
}

function transition(
  rescueCase: RescueCase,
  from: readonly RescueCaseState[],
  to: RescueCaseState,
  reason: string,
  at: string,
): RescueCase {
  if (!from.includes(rescueCase.state)) {
    throw new Error(`rescue case ${rescueCase.jobRef}: cannot move from ${rescueCase.state} to ${to}`);
  }
  if (Number.isNaN(Date.parse(at))) throw new Error('rescue transition time must be an ISO timestamp string');
  rescueCase.state = to;
  rescueCase.events.push({ type: to, reason, at });
  return rescueCase;
}

function nowIso(at?: string): string {
  return at ?? new Date().toISOString();
}

/** Triage a reported case. An uncovered failure class closes
 *  here, as CLOSED_UNCOVERED, before any buyer notice or payout
 *  planning. */
export function triageRescueCase(rescueCase: RescueCase, at?: string): RescueCase {
  if (isUncovered(rescueCase.failureClass)) {
    return transition(
      rescueCase,
      ['REPORTED'],
      'CLOSED_UNCOVERED',
      `failure class ${rescueCase.failureClass} is not covered by the rescue retainer`,
      nowIso(at),
    );
  }
  return transition(
    rescueCase,
    ['REPORTED'],
    'TRIAGED',
    'evidence trail preserved; failure class is covered by the rescue retainer',
    nowIso(at),
  );
}

/** Mark the buyer as notified under the pre-agreed script (see
 *  buyerNoticeFor). Only a triaged, covered case reaches this
 *  step. */
export function notifyBuyer(rescueCase: RescueCase, at?: string): RescueCase {
  return transition(
    rescueCase,
    ['TRIAGED'],
    'BUYER_NOTIFIED',
    'buyer notified under the pre-agreed rescue script',
    nowIso(at),
  );
}

export function completeByBilly(rescueCase: RescueCase, at?: string): RescueCase {
  return transition(
    rescueCase,
    ['BUYER_NOTIFIED'],
    'COMPLETED_BY_BILLY',
    'eligible work completed by Billy',
    nowIso(at),
  );
}

export function markReassigned(rescueCase: RescueCase, at?: string): RescueCase {
  return transition(
    rescueCase,
    ['BUYER_NOTIFIED'],
    'REASSIGNED',
    'eligible work reassigned; payout planned under the outbound money rule',
    nowIso(at),
  );
}

export function closeUncovered(rescueCase: RescueCase, at?: string): RescueCase {
  return transition(
    rescueCase,
    ['REPORTED', 'TRIAGED', 'BUYER_NOTIFIED'],
    'CLOSED_UNCOVERED',
    `failure class ${rescueCase.failureClass} is not covered by the rescue retainer`,
    nowIso(at),
  );
}

// ------------------------------------------------------------------
// THE BUYER NOTICE. The pre-agreed script, with the case's job
// ref, failure class, and remedy filled in. Factual only: what
// failed, what happens next, and where replacement money comes
// from. The rendered script must pass the catalog copy guard
// before it leaves this module.
// ------------------------------------------------------------------
export const BUYER_NOTICE_TEMPLATE =
  'Rescue notice for job {jobRef}: a failure of class {failureClass} was reported. ' +
  'Billy has triaged the case and preserved the evidence trail. ' +
  'Remedy: {remedy}. ' +
  'Replacement payments come only from funds already collected for that job and never exceed them.';

export function buyerNoticeFor(rescueCase: RescueCase): string {
  const notice = BUYER_NOTICE_TEMPLATE.replace('{jobRef}', rescueCase.jobRef)
    .replace('{failureClass}', rescueCase.failureClass)
    .replace('{remedy}', rescueCase.remedy);
  assertCleanCopy(notice, `rescue buyer notice for ${rescueCase.jobRef}`);
  return notice;
}

// ------------------------------------------------------------------
// REASSIGNMENT PAYOUT GUARD. Planning a reassignment payout is
// not moving money -- it is asking the outbound money rule
// whether this payout could ever be lawful for this job. The
// verdict returned IS the rule's verdict, with amounts converted
// from integer cents to micro via centsToMicro. Uncovered
// failure classes are refused before the rule is consulted and
// before any payout is planned.
// ------------------------------------------------------------------
export interface ReassignmentPayoutInput {
  jobRef: string;
  failureClass?: string;
  collectedForJobCents: number;
  payoutCents: number;
}

export type ReassignmentPayoutVerdict = ReturnType<typeof evaluateOutboundMoneyRule>;

export function planReassignmentPayout(input: ReassignmentPayoutInput): ReassignmentPayoutVerdict {
  if (input.failureClass !== undefined && isUncovered(input.failureClass)) {
    return {
      ok: false,
      reason: `rescue retainer: failure class ${input.failureClass} is not covered; no reassignment payout is planned`,
    };
  }
  if (input.failureClass !== undefined && !isCovered(input.failureClass)) {
    return {
      ok: false,
      reason: `rescue retainer: unknown failure class ${input.failureClass}; no reassignment payout is planned`,
    };
  }
  assertNonNegativeCents(input.collectedForJobCents, 'collectedForJobCents');
  assertNonNegativeCents(input.payoutCents, 'payoutCents');
  return evaluateOutboundMoneyRule({
    purpose: 'work_payment',
    amountMicro: centsToMicro(input.payoutCents),
    receivedForJobMicro: centsToMicro(input.collectedForJobCents),
  });
}
