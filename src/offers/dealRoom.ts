// offers/dealRoom.ts
// THE DEAL ROOM (mechanism 7; catalog id 'deal_room_pass',
// $29/month per clone).
//
// Clone-only Deal Room: structured buyer briefs reach members 48
// hours before public posting, with a standard bid room, buyer
// funding-status fields, and deadline reminders. It sells speed
// and organization -- not exclusivity, and never a guaranteed
// award (catalog copy, offers/catalog.ts).
//
// Two hard rules live here:
//  - publicAt is ALWAYS createdAt + 48h. It is computed in
//    publishBrief() and never accepted from input, so no caller
//    can shorten (or lengthen) the member window by supplying a
//    timestamp.
//  - A brief carries NO buyer contact details. The room never
//    sells or transfers buyer contact details, so publishBrief()
//    rejects any brief whose fields contain an email-shaped or
//    phone-shaped string.

import { assertPositiveCents } from './types.js';

export const DEAL_ROOM_OFFER_ID = 'deal_room_pass';
export const MONTHLY_CENTS = 2_900;

/** The member early-access window: 48 hours, in milliseconds. */
export const EARLY_ACCESS_MS = 48 * 3_600_000;

/** Any timestamp this module accepts: ISO string, Date, or epoch ms. */
export type TimeInput = string | Date | number;

function toMs(at: TimeInput): number {
  const ms = at instanceof Date ? at.getTime() : typeof at === 'number' ? at : Date.parse(at);
  if (!Number.isFinite(ms)) throw new Error(`invalid timestamp: ${String(at)}`);
  return ms;
}

function toIso(at: TimeInput): string {
  return new Date(toMs(at)).toISOString();
}

// ------------------------------------------------------------------
// MEMBERSHIP. A clone is a member from activeFrom through
// paidThrough (inclusive at both ends: the paid-through instant is
// the last covered instant of the paid month).
// ------------------------------------------------------------------
export interface DealRoomMembership {
  cloneWallet: string;
  /** ISO timestamp the membership became active. */
  activeFrom: string;
  /** ISO timestamp the paid period runs through. */
  paidThrough: string;
}

export function isMemberAt(m: DealRoomMembership | null | undefined, at: TimeInput): boolean {
  if (!m) return false;
  const t = toMs(at);
  return t >= toMs(m.activeFrom) && t <= toMs(m.paidThrough);
}

// ------------------------------------------------------------------
// BUYER BRIEFS. Structured work briefs with a funding-status field
// and NO buyer contact details -- see the validation below.
// ------------------------------------------------------------------
export type FundingStatus = 'funded' | 'unfunded' | 'unknown';

export interface BuyerBrief {
  id: string;
  title: string;
  serviceClass: string;
  budgetCents: number;
  fundingStatus: FundingStatus;
  /** ISO timestamp the work is due. */
  deadline: string;
  /** ISO timestamp the brief entered the room. */
  createdAt: string;
  /** ISO timestamp of public posting: ALWAYS createdAt + 48h,
   *  computed by publishBrief(), never taken from input. */
  publicAt: string;
}

/** What a caller may supply to publishBrief(). publicAt is not a
 *  field here at all; a caller that smuggles one in anyway has it
 *  ignored (see publishBrief). */
export interface BuyerBriefInput {
  id: string;
  title: string;
  serviceClass: string;
  budgetCents: number;
  fundingStatus: FundingStatus;
  deadline: string;
  createdAt: string;
}

const EMAIL_SHAPED = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const PHONE_SHAPED =
  /(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]\d{3}[\s.-]\d{4}|\b\d{10,}\b/;

export type BriefValidation =
  | { ok: true }
  | { ok: false; reason: string; field?: string };

/** Reject any brief carrying buyer contact details: an email-shaped
 *  or phone-shaped string in ANY string field is a refusal. The
 *  room never sells or transfers buyer contact details. */
export function validateBrief(brief: Record<string, unknown> | BuyerBriefInput): BriefValidation {
  for (const [field, value] of Object.entries(brief)) {
    if (typeof value !== 'string') continue;
    if (EMAIL_SHAPED.test(value)) {
      return { ok: false, reason: 'buyer_contact_details_forbidden', field };
    }
    if (PHONE_SHAPED.test(value)) {
      return { ok: false, reason: 'buyer_contact_details_forbidden', field };
    }
  }
  return { ok: true };
}

/** Publish a brief into the room. publicAt is computed here as
 *  createdAt + 48h; any publicAt on the input object is ignored.
 *  Throws on a brief carrying buyer contact details. */
export function publishBrief(input: BuyerBriefInput): BuyerBrief {
  const raw = input as unknown as Record<string, unknown>;
  const validation = validateBrief(raw);
  if (!validation.ok) {
    throw new Error(
      `brief rejected: ${validation.reason} in field ${validation.field ?? 'unknown'}`,
    );
  }
  assertPositiveCents(input.budgetCents, 'brief budget');
  const createdMs = toMs(input.createdAt);
  const brief: BuyerBrief = {
    id: input.id,
    title: input.title,
    serviceClass: input.serviceClass,
    budgetCents: input.budgetCents,
    fundingStatus: input.fundingStatus,
    deadline: toIso(input.deadline),
    createdAt: new Date(createdMs).toISOString(),
    publicAt: new Date(createdMs + EARLY_ACCESS_MS).toISOString(),
  };
  return brief;
}

/** When a member may see the brief: the moment it is created. */
export function memberVisibleAt(brief: BuyerBrief): string {
  return brief.createdAt;
}

/** When everyone else may see the brief: its public posting time. */
export function publicVisibleAt(brief: BuyerBrief): string {
  return brief.publicAt;
}

export interface BriefViewer {
  cloneWallet: string | null;
  membership?: DealRoomMembership | null;
}

/** Visibility gate. Members (a membership for the viewer's own
 *  wallet, active at `at`) see a brief from createdAt; everyone
 *  else only from publicAt. */
export function canSeeBrief(brief: BuyerBrief, viewer: BriefViewer, at: TimeInput): boolean {
  const t = toMs(at);
  const isMember =
    viewer.cloneWallet !== null &&
    viewer.membership != null &&
    viewer.membership.cloneWallet === viewer.cloneWallet &&
    isMemberAt(viewer.membership, at);
  if (isMember) return t >= toMs(memberVisibleAt(brief));
  return t >= toMs(publicVisibleAt(brief));
}

// ------------------------------------------------------------------
// BID LOG. Bids are appended to the room's bid log. A bid before a
// non-member's visibility time is impossible for non-members:
// submitBid enforces the same canSeeBrief gate before appending.
// ------------------------------------------------------------------
export interface Bid {
  briefId: string;
  cloneWallet: string;
  amountCents: number;
  /** ISO timestamp the bid was placed. */
  at: string;
}

export const bidLog: Bid[] = [];

export function clearBidLog(): void {
  bidLog.length = 0;
}

export type SubmitBidResult =
  | { ok: true; bid: Bid }
  | { ok: false; reason: string };

export function submitBid(
  brief: BuyerBrief,
  cloneWallet: string,
  amountCents: number,
  at: TimeInput,
  membership?: DealRoomMembership | null,
  log: Bid[] = bidLog,
): SubmitBidResult {
  assertPositiveCents(amountCents, 'bid amount');
  if (!canSeeBrief(brief, { cloneWallet, membership: membership ?? null }, at)) {
    return { ok: false, reason: 'brief_not_visible' };
  }
  const bid: Bid = { briefId: brief.id, cloneWallet, amountCents, at: toIso(at) };
  log.push(bid);
  return { ok: true, bid };
}
