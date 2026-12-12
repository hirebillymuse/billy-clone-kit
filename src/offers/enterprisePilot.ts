// offers/enterprisePilot.ts
// ENTERPRISE CLONE PILOT (mechanism 25; catalog offer
// 'enterprise_pilot'). SEQUENCED: this module builds the sellable
// packet, not a runtime -- seat registry, security packet outline,
// training agenda, and results-review template, staged in the kit
// for the first enterprise inquiry. Procurement and security
// review set a clock longer than 14 days, so the pilot is never
// counted in the launch forecast.
//
// Fixed scope: $2,500 per cohort of up to ten internal clone
// seats, on the buyer's own infrastructure and credentials. Billy
// never takes custody of funds or keys -- stated in
// PILOT_DISCLOSURE and checked by the copy guard at load.

import { assertCleanCopy } from './catalog.js';

export const ENTERPRISE_PILOT_OFFER_ID = 'enterprise_pilot';

/** The fixed pilot price: $2,500 per 10-clone cohort, in cents. */
export const PILOT_PRICE_CENTS = 250000;

/** A pilot cohort never exceeds ten seats. */
export const MAX_SEATS = 10;

export type PilotState =
  | 'PROPOSED'
  | 'SCOPED'
  | 'IN_REVIEW'
  | 'SCHEDULED'
  | 'DELIVERED'
  | 'DECLINED';

/** The pilot disclosure, verbatim on every packet surface. */
export const PILOT_DISCLOSURE =
  "This pilot runs on the buyer's own infrastructure and credentials; " +
  'Billy never takes custody of funds or keys; ' +
  "procurement timelines are the buyer's.";

export interface PilotSeat {
  seatNo: number;
  cloneName?: string;
}

export interface PilotPackage {
  cohortId: string;
  buyerRef: string;
  seats: PilotSeat[];
  priceCents: number;
  state: PilotState;
  disclosure: string;
}

type SeatInput =
  | number
  | readonly (string | { cloneName?: string } | PilotSeat)[];

function normalizeSeats(seats: SeatInput | undefined): PilotSeat[] {
  if (seats === undefined) return [];
  if (typeof seats === 'number') {
    if (!Number.isInteger(seats) || seats < 0) {
      throw new Error('pilot seat count must be a non-negative integer');
    }
    if (seats > MAX_SEATS) {
      throw new Error(`enterprise pilot refuses seats over ${MAX_SEATS} (got ${seats})`);
    }
    return Array.from({ length: seats }, (_, i) => ({ seatNo: i + 1 }));
  }
  if (seats.length > MAX_SEATS) {
    throw new Error(`enterprise pilot refuses seats over ${MAX_SEATS} (got ${seats.length})`);
  }
  return seats.map((seat, i) => {
    if (typeof seat === 'string') return { seatNo: i + 1, cloneName: seat };
    return { seatNo: i + 1, ...(seat.cloneName ? { cloneName: seat.cloneName } : {}) };
  });
}

/** Create a pilot package (the seat registry for one cohort).
 *  Refuses more than MAX_SEATS seats -- a bigger cohort is a
 *  second pilot, not a bigger packet. */
export function createPilot(input: {
  cohortId?: string;
  id?: string;
  buyerRef: string;
  seats?: SeatInput;
  seatCount?: number;
}): PilotPackage {
  if (!input.buyerRef) throw new Error('pilot buyerRef is required');
  const seats = normalizeSeats(input.seats ?? input.seatCount);
  return {
    cohortId: input.cohortId ?? input.id ?? `pilot-${input.buyerRef}`,
    buyerRef: input.buyerRef,
    seats,
    priceCents: PILOT_PRICE_CENTS,
    state: 'PROPOSED',
    disclosure: PILOT_DISCLOSURE,
  };
}

// ------------------------------------------------------------------
// THE PACKET BUILDERS. Plain section/session lists a buyer-facing
// packet is assembled from; no runtime behaviour hides in them.
// ------------------------------------------------------------------

/** Security packet outline: the section titles of the security
 *  packet a buyer's reviewers receive before any seat is filled. */
export function securityPacketOutline(): string[] {
  return [
    'Data handling',
    'No-custody statement',
    'Disclosed-AI statement',
    'Kill-switch',
    'Audit trail',
  ];
}

/** Operator training agenda: the session list for the cohort's
 *  operators, in delivery order. */
export function trainingAgenda(): string[] {
  return [
    'Session 1: Clone roles, mandate, and disclosed-AI operation',
    'Session 2: Treasury policy, spending limits, and the no-custody rule',
    'Session 3: Delivery evidence, acceptance records, and the kill-switch drill',
    'Session 4: Audit trail review and escalation paths',
  ];
}

export interface ResultsReviewTemplate {
  sections: string[];
  /** Fields the review must fill, beyond the section headings. */
  fields: string[];
  /** The one field no review may omit. */
  mandatoryFields: string[];
}

/** Results-review template: the sections of the private results
 *  review, including the mandatory scale / no-scale
 *  recommendation -- a pilot ends in a decision, not a summary. */
export function resultsReviewTemplate(): ResultsReviewTemplate {
  const sections = [
    'Pilot scope and seats delivered',
    'Work delivered and acceptance outcomes',
    'Policy and security incidents',
    'Costs against the fixed pilot price',
    'Scale / no-scale recommendation',
  ];
  return {
    sections,
    fields: [...sections],
    mandatoryFields: ['scale / no-scale recommendation'],
  };
}

// The disclosure ships to buyers, so the copy guard checks it at
// module load, exactly as it checks the catalog copy.
assertCleanCopy(PILOT_DISCLOSURE, 'enterprise pilot disclosure');
for (const title of securityPacketOutline()) {
  assertCleanCopy(title, 'enterprise pilot security packet');
}
for (const session of trainingAgenda()) {
  assertCleanCopy(session, 'enterprise pilot training agenda');
}
