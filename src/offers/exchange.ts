// offers/exchange.ts
// CLONE EXCHANGE CONCIERGE (mechanism 10; catalog id
// 'exchange_concierge_listing'): a managed sale process for a clone
// operation -- verified history room, a valuation worksheet built
// ONLY on confirmed receipts, standard sale terms, buyer Q&A log,
// migration checklist, and registry-transfer coordination.
//
// Money terms (fixed in offers/catalog.ts and
// beacons/registry.json; do not change here):
//  - $49 listing fee (LISTING_FEE_CENTS), paid before listing.
//  - 3% concierge commission on a completed sale
//    (COMMISSION_PCT), computed on the sale price.
//  - The 2% registry transfer royalty (TRANSFER_ROYALTY_PCT) is a
//    SEPARATE, already-catalogued charge that rides the registry
//    transfer itself. It is referenced here as a constant only --
//    this module does not compute, collect, or reimplement it.
//
// Listing eligibility is the "no speculative pre-revenue
// valuations" rule, enforced in code: a clone may list only when
// its record holds at least one entry that passes
// countsAsConfirmedPayment (net-positive, delivery gate PASS --
// see ledger/agencyLedger.ts). A clone with no confirmed payment
// has nothing verified to sell, so there is nothing to list.

import {
  countsAsConfirmedPayment,
  type ConfirmedPaymentEntry,
} from '../ledger/agencyLedger.js';
import { assertPositiveCents, pctOfCents } from './types.js';

export const EXCHANGE_OFFER_ID = 'exchange_concierge_listing';

/** Listing fee: $49, paid up front, referenced by its payment ref. */
export const LISTING_FEE_CENTS = 4_900;

/** Concierge commission on a completed sale: 3% of the sale price. */
export const COMMISSION_PCT = 3;

/** The registry transfer royalty: 2%, charged separately by the
 *  registry transfer path (already catalogued). Referenced here so
 *  sale paperwork can disclose the full cost stack; NOT collected
 *  by this module and never added to the concierge commission. */
export const TRANSFER_ROYALTY_PCT = 2;

// ------------------------------------------------------------------
// VALUATION WORKSHEET. Built only on confirmed receipts: every
// figure below is derived mechanically from entries that pass
// countsAsConfirmedPayment, net of refunds. No projections, no
// asking-price anchoring, no operator-supplied inputs -- the
// worksheet accepts entries (and an as-of anchor) and nothing else.
//
// The suggested range is a MECHANICAL WORKSHEET MULTIPLE -- low =
// 6x trailing-90-day confirmed gross, high = 12x -- printed on the
// worksheet with that label. It is not an appraisal, not a market
// valuation, and not a promise about what a buyer will pay.
// ------------------------------------------------------------------

/** The label that must ride every suggested range this worksheet
 *  produces, so the numbers can never be quoted without it. */
export const MECHANICAL_RANGE_LABEL =
  'Mechanical worksheet multiple (6x-12x trailing-90-day confirmed gross) -- not an appraisal';

const TRAILING_WINDOW_DAYS = 90;
const RANGE_LOW_MULTIPLE = 6;
const RANGE_HIGH_MULTIPLE = 12;

export interface ValuationWorksheet {
  /** Sum of net (gross - refunded) cents over confirmed entries. */
  confirmedGrossCents: number;
  /** How many entries counted as confirmed payments. */
  confirmedJobCount: number;
  /** Net confirmed cents inside the trailing 90 days before asOf. */
  trailing90DayGrossCents: number;
  /** Median net job size across confirmed entries (cents). For an
   *  even count, the floored average of the two middle values. */
  medianJobSizeCents: number;
  /** RANGE_LOW_MULTIPLE x trailing-90-day gross. */
  suggestedLowCents: number;
  /** RANGE_HIGH_MULTIPLE x trailing-90-day gross. */
  suggestedHighCents: number;
  /** Always MECHANICAL_RANGE_LABEL. */
  suggestedRangeLabel: string;
  /** ISO timestamp the trailing window is anchored to: the asOf
   *  argument, or the newest confirmed entry when none is given. */
  asOf: string;
}

export function valuationWorksheet(
  entries: readonly ConfirmedPaymentEntry[],
  asOf?: string,
): ValuationWorksheet {
  const confirmed = entries.filter(countsAsConfirmedPayment);
  const nets = confirmed.map((e) => e.grossCents - e.refundedCents);
  const confirmedGrossCents = nets.reduce((sum, n) => sum + n, 0);

  // Anchor the trailing window deterministically: an explicit asOf
  // wins; otherwise the newest confirmed entry's own timestamp, so
  // the worksheet never depends on the wall clock.
  const anchor =
    asOf ??
    confirmed
      .map((e) => e.confirmedAt)
      .sort()
      .at(-1) ??
    new Date(0).toISOString();
  const anchorMs = Date.parse(anchor);
  const windowStartMs = anchorMs - TRAILING_WINDOW_DAYS * 86_400_000;
  const trailing90DayGrossCents = confirmed.reduce((sum, e) => {
    const t = Date.parse(e.confirmedAt);
    return t >= windowStartMs && t <= anchorMs ? sum + (e.grossCents - e.refundedCents) : sum;
  }, 0);

  const sorted = [...nets].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const medianJobSizeCents =
    sorted.length === 0
      ? 0
      : sorted.length % 2 === 1
        ? sorted[mid]
        : Math.floor((sorted[mid - 1] + sorted[mid]) / 2);

  return {
    confirmedGrossCents,
    confirmedJobCount: confirmed.length,
    trailing90DayGrossCents,
    medianJobSizeCents,
    suggestedLowCents: RANGE_LOW_MULTIPLE * trailing90DayGrossCents,
    suggestedHighCents: RANGE_HIGH_MULTIPLE * trailing90DayGrossCents,
    suggestedRangeLabel: MECHANICAL_RANGE_LABEL,
    asOf: anchor,
  };
}

// ------------------------------------------------------------------
// LISTINGS AND THE SALE WORKFLOW.
//
// State machine (validated transitions; anything not listed throws):
//   LISTED      -> UNDER_OFFER | WITHDRAWN
//   UNDER_OFFER -> IN_TRANSFER | LISTED (offer fell through) |
//                  WITHDRAWN
//   IN_TRANSFER -> SOLD
//   SOLD        -> (terminal)
//   WITHDRAWN   -> (terminal)
//
// LISTED -> SOLD is deliberately NOT a transition: a sale must pass
// through an accepted offer (UNDER_OFFER) and the registry-transfer
// step (IN_TRANSFER) before it can close, because the commission is
// earned on a COMPLETED sale and the transfer checklist is the
// completion path. Skipping steps would let a listing be marked
// sold with no transfer ever coordinated.
// ------------------------------------------------------------------

export type ExchangeListingState =
  | 'LISTED'
  | 'UNDER_OFFER'
  | 'IN_TRANSFER'
  | 'SOLD'
  | 'WITHDRAWN';

export interface ExchangeListing {
  listingId: string;
  cloneWallet: string;
  askingPriceCents: number;
  /** Always LISTING_FEE_CENTS; the fee this listing was paid under. */
  listingFeeCents: number;
  /** Payment ref (tx hash or venue entry id) for the listing fee. */
  listingFeeTxHash: string;
  state: ExchangeListingState;
  listedAt: string;
  /** The worksheet the listing was admitted on, frozen at listing. */
  worksheet: ValuationWorksheet;
  /** Set only when the listing reaches SOLD. */
  salePriceCents?: number;
  /** Concierge commission on the sale price, set on SOLD. The 2%
   *  registry transfer royalty is separate and never included. */
  commissionCents?: number;
}

export interface CreateListingInput {
  cloneWallet: string;
  entries: ConfirmedPaymentEntry[];
  askingPriceCents: number;
  /** Payment ref proving the $49 listing fee was paid. Required. */
  listingFeeTxHash: string;
  /** ISO timestamp of the listing. */
  at: string;
}

/** Admit a clone operation to the exchange. Throws unless the
 *  record holds at least one confirmed payment (the no-speculative-
 *  pre-revenue-valuations rule) and the listing fee ref is present. */
export function createListing(input: CreateListingInput): ExchangeListing {
  if (!input.cloneWallet) throw new Error('cloneWallet is required');
  assertPositiveCents(input.askingPriceCents, 'askingPriceCents');
  if (!input.listingFeeTxHash) {
    throw new Error('listing fee payment ref is required (listingFeeTxHash)');
  }
  if (!input.entries.some(countsAsConfirmedPayment)) {
    throw new Error(
      'listing refused: no confirmed payment record -- listings require at least one confirmed payment (no speculative pre-revenue valuations)',
    );
  }
  return {
    listingId: `exchange:${input.cloneWallet}:${input.at}`,
    cloneWallet: input.cloneWallet,
    askingPriceCents: input.askingPriceCents,
    listingFeeCents: LISTING_FEE_CENTS,
    listingFeeTxHash: input.listingFeeTxHash,
    state: 'LISTED',
    listedAt: input.at,
    worksheet: valuationWorksheet(input.entries, input.at),
  };
}

const ALLOWED_TRANSITIONS: Readonly<Record<ExchangeListingState, readonly ExchangeListingState[]>> = {
  LISTED: ['UNDER_OFFER', 'WITHDRAWN'],
  UNDER_OFFER: ['IN_TRANSFER', 'LISTED', 'WITHDRAWN'],
  IN_TRANSFER: ['SOLD'],
  SOLD: [],
  WITHDRAWN: [],
};

export interface TransitionOptions {
  /** Required when moving to SOLD: the completed sale price. */
  salePriceCents?: number;
}

/** Move a listing through the sale workflow. Returns a new listing
 *  record; the input is not mutated. Throws on any transition the
 *  state machine does not allow. */
export function transitionListing(
  listing: ExchangeListing,
  next: ExchangeListingState,
  opts: TransitionOptions = {},
): ExchangeListing {
  if (!ALLOWED_TRANSITIONS[listing.state].includes(next)) {
    throw new Error(`invalid listing transition: ${listing.state} -> ${next}`);
  }
  if (next === 'SOLD') {
    if (opts.salePriceCents === undefined) {
      throw new Error('salePriceCents is required to close a listing as SOLD');
    }
    assertPositiveCents(opts.salePriceCents, 'salePriceCents');
    return {
      ...listing,
      state: 'SOLD',
      salePriceCents: opts.salePriceCents,
      commissionCents: conciergeCommissionCents(opts.salePriceCents),
    };
  }
  return { ...listing, state: next };
}

/** The concierge commission on a completed sale: 3% of the sale
 *  price, floored. The separate 2% registry transfer royalty is
 *  not part of this figure. */
export function conciergeCommissionCents(salePriceCents: number): number {
  assertPositiveCents(salePriceCents, 'salePriceCents');
  return pctOfCents(salePriceCents, COMMISSION_PCT);
}

// ------------------------------------------------------------------
// TRANSFER CHECKLIST. The migration steps the concierge coordinates
// once a listing is IN_TRANSFER. Returned as plain strings so the
// history room can render them without a second source of truth.
// ------------------------------------------------------------------

export function transferChecklist(): readonly string[] {
  return [
    'Registry transfer: move the clone registry record to the buyer wallet and settle the separate 2% registry transfer royalty on the transfer path',
    'Venue accounts note: list every venue account tied to the operation, which ones transfer, which the buyer must open fresh, and any venue terms that restrict transfer',
    'Buyer Q&A log handover: export the full buyer question-and-answer log from the sale process and hand it to both parties',
    'History room export: export the verified history room (confirmed-payment record and delivery-gate outcomes) for the buyer',
  ];
}
