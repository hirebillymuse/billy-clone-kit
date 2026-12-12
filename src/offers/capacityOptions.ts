// offers/capacityOptions.ts
// CAPACITY OPTIONS DESK (mechanism 15; catalog id
// 'capacity_option'). Buyers reserve a named clone's future
// capacity for a defined window and service class with an 8%
// option premium on the reserved value, credited on exercise
// under rules disclosed before purchase. Billy keeps 25% of the
// premium for the option ledger; the clone receives 75% -- and
// only after the premium is collected. splitPremium refuses
// until a collection tx hash is on the option record, so the
// clone's share can never be paid out of an uncollected premium.
//
// On expiry the premium is not credited and not refunded by
// Billy: it was disclosed as an option premium before purchase,
// and Billy never initiates refunds.

import { assertPositiveCents, pctOfCents } from './types.js';

export const CAPACITY_OPTION_OFFER_ID = 'capacity_option';
export const PREMIUM_PCT = 8;
export const BILLY_PREMIUM_SHARE_PCT = 25;

export interface CapacityWindow {
  /** ISO timestamp the window opens. */
  startsAt: string;
  /** ISO timestamp the window closes. */
  endsAt: string;
  capacityJobs: number;
}

export interface CapacityCalendar {
  cloneWallet: string;
  serviceClass: string;
  windows: CapacityWindow[];
}

export function createCapacityCalendar(cloneWallet: string, serviceClass: string): CapacityCalendar {
  if (!cloneWallet) throw new Error('cloneWallet is required');
  if (!serviceClass) throw new Error('serviceClass is required');
  return { cloneWallet, serviceClass, windows: [] };
}

/** Publish one window on a calendar. Returns the windowRef an
 *  option is created against: the window's index in the calendar,
 *  as a string, stable for the life of the calendar. */
export function publishWindow(calendar: CapacityCalendar, window: CapacityWindow): string {
  const startsAt = Date.parse(window.startsAt);
  const endsAt = Date.parse(window.endsAt);
  if (Number.isNaN(startsAt) || Number.isNaN(endsAt)) {
    throw new Error('window startsAt and endsAt must be valid timestamps');
  }
  if (endsAt <= startsAt) throw new Error('window end must be after window start');
  if (!Number.isInteger(window.capacityJobs) || window.capacityJobs < 1) {
    throw new Error('window capacityJobs must be at least 1');
  }
  calendar.windows.push({ ...window });
  return String(calendar.windows.length - 1);
}

export type CapacityOptionState = 'OPEN' | 'EXERCISED' | 'EXPIRED' | 'CANCELLED_TERMS_BREACH';

export interface CapacityOption {
  id: string;
  buyerRef: string;
  cloneWallet: string;
  serviceClass: string;
  windowRef: string;
  /** ISO timestamp the reserved window ends; exercise must land
   *  before it, expiry only after it. */
  windowEndsAt: string;
  reservedValueCents: number;
  /** 8% of the reserved value, floored. */
  premiumCents: number;
  state: CapacityOptionState;
  /** Set only when the premium has actually been collected. */
  premiumCollectedTxHash: string | null;
  /** Premium credited toward the job on exercise; 0 otherwise. */
  creditedCents: number;
}

export function createOption(input: {
  id: string;
  buyerRef: string;
  cloneWallet: string;
  serviceClass: string;
  windowRef: string;
  windowEndsAt: string;
  reservedValueCents: number;
}): CapacityOption {
  if (!input.id) throw new Error('option id is required');
  if (!input.buyerRef) throw new Error('buyerRef is required');
  if (!input.cloneWallet) throw new Error('cloneWallet is required');
  if (!input.serviceClass) throw new Error('serviceClass is required');
  if (Number.isNaN(Date.parse(input.windowEndsAt))) {
    throw new Error('windowEndsAt must be a valid timestamp');
  }
  assertPositiveCents(input.reservedValueCents, 'reservedValueCents');
  return {
    id: input.id,
    buyerRef: input.buyerRef,
    cloneWallet: input.cloneWallet,
    serviceClass: input.serviceClass,
    windowRef: input.windowRef,
    windowEndsAt: input.windowEndsAt,
    reservedValueCents: input.reservedValueCents,
    premiumCents: pctOfCents(input.reservedValueCents, PREMIUM_PCT),
    state: 'OPEN',
    premiumCollectedTxHash: null,
    creditedCents: 0,
  };
}

/** Record that the option premium has been collected. Only a
 *  collected premium can be split (see splitPremium). */
export function markPremiumCollected(option: CapacityOption, txHash: string): CapacityOption {
  if (!txHash) throw new Error('premium collection requires a tx hash');
  option.premiumCollectedTxHash = txHash;
  return option;
}

export type PremiumSplit =
  | { ok: true; billyCents: number; cloneCents: number }
  | { ok: false; reason: string };

/** Split a collected premium: Billy keeps 25%, the clone
 *  receives 75%. REFUSES until the premium is collected -- the
 *  clone's share is paid only after collection, never before. */
export function splitPremium(option: CapacityOption): PremiumSplit {
  if (option.premiumCollectedTxHash === null) {
    return { ok: false, reason: 'premium_not_collected' };
  }
  const billyCents = pctOfCents(option.premiumCents, BILLY_PREMIUM_SHARE_PCT);
  return { ok: true, billyCents, cloneCents: option.premiumCents - billyCents };
}

/** Exercise an OPEN option before its window ends: the premium
 *  is credited toward the job. */
export function exercise(
  option: CapacityOption,
  at: string,
): { option: CapacityOption; creditedCents: number } {
  if (option.state !== 'OPEN') throw new Error(`only an OPEN option can be exercised (option is ${option.state})`);
  if (Number.isNaN(Date.parse(at))) throw new Error('exercise time must be a valid timestamp');
  if (Date.parse(at) >= Date.parse(option.windowEndsAt)) {
    throw new Error('option window has ended; an expired option cannot be exercised');
  }
  option.state = 'EXERCISED';
  option.creditedCents = option.premiumCents;
  return { option, creditedCents: option.premiumCents };
}

/** Expire an OPEN, unexercised option after its window ends.
 *  The premium is not credited and not refunded by Billy: it was
 *  disclosed as an option premium, and Billy never initiates
 *  refunds. */
export function expire(
  option: CapacityOption,
  at: string,
): { option: CapacityOption; creditedCents: number; billyRefundCents: number } {
  if (option.state !== 'OPEN') throw new Error(`only an OPEN option can expire (option is ${option.state})`);
  if (Number.isNaN(Date.parse(at))) throw new Error('expiry time must be a valid timestamp');
  if (Date.parse(at) <= Date.parse(option.windowEndsAt)) {
    throw new Error('option window has not ended yet; it cannot expire early');
  }
  option.state = 'EXPIRED';
  option.creditedCents = 0;
  return { option, creditedCents: 0, billyRefundCents: 0 };
}

/** Cancel an option for a terms breach. No premium math changes
 *  here; the breach record is the outcome. */
export function cancelForTermsBreach(option: CapacityOption): CapacityOption {
  if (option.state !== 'OPEN') {
    throw new Error(`only an OPEN option can be cancelled for a terms breach (option is ${option.state})`);
  }
  option.state = 'CANCELLED_TERMS_BREACH';
  option.creditedCents = 0;
  return option;
}
