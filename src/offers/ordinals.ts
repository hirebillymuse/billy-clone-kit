// offers/ordinals.ts
// GENESIS ORDINAL AUCTION (mechanism 2, offer id
// 'genesis_ordinal_auction'; price/copy fixed in offers/catalog.ts:
// minimum bid $25 = 2500 cents).
//
// Registry ordinals #001-#100 are RESERVED for the Genesis auction
// from the moment an allocator exists -- before any ordinary
// registration can be assigned one. Ordinary registrations take
// sequence numbers starting at 101. A Genesis ordinal is assigned
// ONLY through the auction path: a closed auction, a winning bid,
// and a confirmed payment reference. Bids alone never assign.
//
// The ordinal is PROVABLY INERT. It is provenance on the registry
// record and nothing else: it never enters the activation payment
// builder, the franchise terms, the franchise wallet, the $5
// activation amount, or the 10% cut. tests/offers-ordinals.test.ts
// proves that by exercising the allocator (auction close and
// winner assignment included) and re-checking the hard constants,
// the byte-identical boot-terms hash, and the exact activation
// transfer for a clone with a Genesis ordinal vs without one.

import { assertCleanCopy } from './catalog.js';
import { assertPositiveCents } from './types.js';

/** Genesis ordinals run 1..100. Nothing above this is a Genesis
 *  ordinal, and no Genesis ordinal is ever handed out as an
 *  ordinary sequence number. */
export const GENESIS_ORDINAL_MAX = 100;

/** The first ordinary (non-Genesis) registry sequence number. */
export const FIRST_ORDINARY_SEQ = GENESIS_ORDINAL_MAX + 1;

/** Default minimum bid for a Genesis ordinal: $25, from the
 *  catalog (offer priceCents for 'genesis_ordinal_auction'). */
export const GENESIS_MIN_BID_CENTS = 2_500;

/** The provenance disclosure, verbatim wherever the ordinal is
 *  described. The ordinal buys a place in the registry's history,
 *  not an advantage inside the kit. */
export const GENESIS_PROVENANCE_DISCLOSURE =
  'Provenance only. This ordinal confers no routing priority, no earnings advantage, and no credential claim.';

export const AUCTION_RULES_COPY =
  `Genesis Ordinal Auction rules: ordinals #001 through #100 are reserved for this auction and are never assigned as ordinary registrations. ` +
  `The minimum bid is $25 per ordinal. Bids placed at or after the auction close are rejected. ` +
  `When the auction closes, each ordinal goes to its highest bid; ties are broken by the earliest bid timestamp. ` +
  `A winning bid assigns nothing by itself: the ordinal is recorded only after the winner's confirmed payment reference is on file. ` +
  GENESIS_PROVENANCE_DISCLOSURE;

assertCleanCopy(GENESIS_PROVENANCE_DISCLOSURE, 'ordinals provenance disclosure');
assertCleanCopy(AUCTION_RULES_COPY, 'ordinals auction rules copy');

/** True by construction, and proven -- not merely asserted -- by
 *  the inertness tests in tests/offers-ordinals.test.ts, which
 *  re-check the terms hash, the hard constants, and the activation
 *  transfer after allocator operations. Kept as a named function
 *  so callers have one obvious place to ask the question. */
export function ordinalAffectsTerms(): false {
  return false;
}

function parseInstant(value: string, what: string): number {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) throw new Error(`${what} must be an ISO timestamp, got: ${value}`);
  return ms;
}

function requireWallet(value: string, what: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${what} must be a non-empty wallet address`);
  }
  return value;
}

function sameWallet(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

export function isGenesisOrdinal(n: number): boolean {
  return Number.isInteger(n) && n >= 1 && n <= GENESIS_ORDINAL_MAX;
}

function requireGenesisOrdinal(n: number): void {
  if (!isGenesisOrdinal(n)) {
    throw new Error(`ordinal must be an integer in 1..${GENESIS_ORDINAL_MAX}, got: ${n}`);
  }
}

// ------------------------------------------------------------------
// Registry record. The ordinal rides the record produced from the
// clone's activation receipt; it changes no field of the receipt
// itself and no term of the activation.
// ------------------------------------------------------------------
export interface CloneRegistryRecord {
  cloneWallet: string;
  /** Genesis ordinal (1..100) won at auction, or null. */
  ordinal: number | null;
  /** Ordinary registration sequence (101+), or null for a clone
   *  whose registry entry is its Genesis ordinal. */
  ordinarySeq: number | null;
  registeredAt: string;
  activationTxHash: string;
}

/** Build a registry record from an activation-receipt-like object.
 *  An ordinal in 1..100 lands in `ordinal`; a sequence of 101+
 *  lands in `ordinarySeq`; null leaves both empty. */
export function registryRecordWithOrdinal(
  receipt: { cloneWallet: string; txHash: string; confirmedAt: string },
  ordinal: number | null,
): CloneRegistryRecord {
  requireWallet(receipt.cloneWallet, 'cloneWallet');
  if (typeof receipt.txHash !== 'string' || receipt.txHash.trim().length === 0) {
    throw new Error('activation txHash must be a non-empty string');
  }
  parseInstant(receipt.confirmedAt, 'confirmedAt');
  let genesisOrdinal: number | null = null;
  let ordinarySeq: number | null = null;
  if (ordinal !== null) {
    if (!Number.isInteger(ordinal) || ordinal < 1) {
      throw new Error(`ordinal must be a positive integer or null, got: ${ordinal}`);
    }
    if (ordinal <= GENESIS_ORDINAL_MAX) genesisOrdinal = ordinal;
    else ordinarySeq = ordinal;
  }
  return {
    cloneWallet: receipt.cloneWallet,
    ordinal: genesisOrdinal,
    ordinarySeq,
    registeredAt: receipt.confirmedAt,
    activationTxHash: receipt.txHash,
  };
}

// ------------------------------------------------------------------
// The auction.
// ------------------------------------------------------------------
export interface AuctionBid {
  bidderWallet: string;
  ordinal: number;
  amountCents: number;
  at: string;
}

export interface AuctionWinner {
  ordinal: number;
  bidderWallet: string;
  amountCents: number;
  /** Timestamp of the winning bid (earliest wins a tie). */
  bidAt: string;
}

export interface GenesisAssignment {
  ordinal: number;
  cloneWallet: string;
  paymentTxHash: string;
  winningBidCents: number;
  assignedAt: string;
}

export interface OrdinalAllocatorState {
  nextOrdinarySeq: number;
  ordinaryAssignments: { cloneWallet: string; ordinarySeq: number }[];
  bids: AuctionBid[];
  auction: { closesAt: string; minBidCents: number } | null;
  auctionClosed: boolean;
  winners: AuctionWinner[];
  genesisAssignments: GenesisAssignment[];
}

export class OrdinalAllocator {
  // Genesis reservation is structural, not a flag: ordinals
  // 1..GENESIS_ORDINAL_MAX exist only as keys of the auction /
  // genesis-assignment state below, and the ordinary counter
  // starts at FIRST_ORDINARY_SEQ, so no ordinary registration can
  // ever be assigned one.
  private nextOrdinarySeq = FIRST_ORDINARY_SEQ;
  private readonly ordinaryByWallet = new Map<string, { cloneWallet: string; ordinarySeq: number }>();
  private bids: AuctionBid[] = [];
  private auction: { closesAt: string; minBidCents: number } | null = null;
  private auctionClosed = false;
  private winners: AuctionWinner[] = [];
  private readonly genesisByOrdinal = new Map<number, GenesisAssignment>();

  /** The next ordinary sequence number that will be handed out.
   *  Starts at 101: 1..100 are reserved for Genesis. */
  get nextOrdinarySequence(): number {
    return this.nextOrdinarySeq;
  }

  /** Assign the next ordinary registration sequence number.
   *  Always >= 101, by construction. */
  assignOrdinary(cloneWallet?: string): number {
    if (cloneWallet !== undefined) {
      requireWallet(cloneWallet, 'cloneWallet');
      const key = cloneWallet.toLowerCase();
      if (this.ordinaryByWallet.has(key)) {
        throw new Error(`clone wallet already has an ordinary sequence: ${cloneWallet}`);
      }
      const seq = this.nextOrdinarySeq++;
      this.ordinaryByWallet.set(key, { cloneWallet, ordinarySeq: seq });
      return seq;
    }
    return this.nextOrdinarySeq++;
  }

  ordinarySeqOf(cloneWallet: string): number | null {
    return this.ordinaryByWallet.get(cloneWallet.toLowerCase())?.ordinarySeq ?? null;
  }

  openAuction(input: { closesAt: string; minBidCents?: number }): void {
    if (this.auction && !this.auctionClosed) throw new Error('an auction is already open');
    if (this.auctionClosed) throw new Error('the Genesis auction has already closed');
    parseInstant(input.closesAt, 'closesAt');
    const minBidCents = input.minBidCents ?? GENESIS_MIN_BID_CENTS;
    assertPositiveCents(minBidCents, 'minBidCents');
    this.auction = { closesAt: input.closesAt, minBidCents };
  }

  placeBid(input: {
    bidderWallet: string;
    ordinal: number;
    amountCents: number;
    at: string;
  }): AuctionBid {
    if (!this.auction) throw new Error('no Genesis auction is open');
    if (this.auctionClosed) throw new Error('the Genesis auction is closed');
    requireWallet(input.bidderWallet, 'bidderWallet');
    requireGenesisOrdinal(input.ordinal);
    assertPositiveCents(input.amountCents, 'amountCents');
    if (input.amountCents < this.auction.minBidCents) {
      throw new Error(
        `bid of ${input.amountCents} cents is below the minimum bid of ${this.auction.minBidCents} cents`,
      );
    }
    const atMs = parseInstant(input.at, 'bid timestamp');
    if (atMs >= parseInstant(this.auction.closesAt, 'closesAt')) {
      throw new Error('bid placed after the auction close');
    }
    if (this.genesisByOrdinal.has(input.ordinal)) {
      throw new Error(`ordinal ${input.ordinal} is already assigned`);
    }
    const bid: AuctionBid = {
      bidderWallet: input.bidderWallet,
      ordinal: input.ordinal,
      amountCents: input.amountCents,
      at: input.at,
    };
    this.bids.push(bid);
    return { ...bid };
  }

  /** Close the auction and compute the per-ordinal winners:
   *  highest bid wins; a tie goes to the earliest bid timestamp.
   *  Returns the winner list -- it ASSIGNS nothing. An ordinal is
   *  recorded only by assignGenesisWinner, with a confirmed
   *  payment reference. */
  closeAuction(at: string): AuctionWinner[] {
    if (!this.auction) throw new Error('no Genesis auction is open');
    if (this.auctionClosed) throw new Error('the Genesis auction is already closed');
    if (parseInstant(at, 'close timestamp') < parseInstant(this.auction.closesAt, 'closesAt')) {
      throw new Error('the auction cannot close before its closesAt time');
    }
    const best = new Map<number, AuctionBid>();
    for (const bid of this.bids) {
      const current = best.get(bid.ordinal);
      if (
        !current ||
        bid.amountCents > current.amountCents ||
        (bid.amountCents === current.amountCents && bid.at < current.at)
      ) {
        best.set(bid.ordinal, bid);
      }
    }
    this.winners = [...best.values()]
      .map((b) => ({
        ordinal: b.ordinal,
        bidderWallet: b.bidderWallet,
        amountCents: b.amountCents,
        bidAt: b.at,
      }))
      .sort((a, b) => a.ordinal - b.ordinal);
    this.auctionClosed = true;
    return this.winners.map((w) => ({ ...w }));
  }

  winnerOf(ordinal: number): AuctionWinner | null {
    const winner = this.winners.find((w) => w.ordinal === ordinal);
    return winner ? { ...winner } : null;
  }

  /** The ONLY path that records a Genesis ordinal. Requires the
   *  closed auction's winning bid for that ordinal, from the
   *  winning wallet, AND a confirmed payment reference -- bids
   *  alone never assign. */
  assignGenesisWinner(input: {
    ordinal: number;
    cloneWallet?: string;
    bidderWallet?: string;
    paymentTxHash?: string;
    at?: string;
  }): GenesisAssignment {
    requireGenesisOrdinal(input.ordinal);
    const cloneWallet = requireWallet(
      input.cloneWallet ?? input.bidderWallet ?? '',
      'cloneWallet',
    );
    if (typeof input.paymentTxHash !== 'string' || input.paymentTxHash.trim().length === 0) {
      throw new Error(
        'a Genesis ordinal can only be assigned with a confirmed payment reference (paymentTxHash)',
      );
    }
    if (!this.auctionClosed) {
      throw new Error('the Genesis auction has not closed; no winner can be assigned yet');
    }
    const winner = this.winners.find((w) => w.ordinal === input.ordinal);
    if (!winner) throw new Error(`ordinal ${input.ordinal} had no winning bid`);
    if (!sameWallet(winner.bidderWallet, cloneWallet)) {
      throw new Error(`ordinal ${input.ordinal} was won by a different wallet`);
    }
    if (this.genesisByOrdinal.has(input.ordinal)) {
      throw new Error(`ordinal ${input.ordinal} is already assigned`);
    }
    const assignedAt = input.at ?? new Date().toISOString();
    parseInstant(assignedAt, 'assignedAt');
    const assignment: GenesisAssignment = {
      ordinal: input.ordinal,
      cloneWallet,
      paymentTxHash: input.paymentTxHash,
      winningBidCents: winner.amountCents,
      assignedAt,
    };
    this.genesisByOrdinal.set(input.ordinal, assignment);
    return { ...assignment };
  }

  genesisAssignmentOf(ordinal: number): GenesisAssignment | null {
    const assignment = this.genesisByOrdinal.get(ordinal);
    return assignment ? { ...assignment } : null;
  }

  genesisOrdinalOf(cloneWallet: string): number | null {
    for (const assignment of this.genesisByOrdinal.values()) {
      if (sameWallet(assignment.cloneWallet, cloneWallet)) return assignment.ordinal;
    }
    return null;
  }

  toJSON(): OrdinalAllocatorState {
    return {
      nextOrdinarySeq: this.nextOrdinarySeq,
      ordinaryAssignments: [...this.ordinaryByWallet.values()].map((entry) => ({ ...entry })),
      bids: this.bids.map((b) => ({ ...b })),
      auction: this.auction ? { ...this.auction } : null,
      auctionClosed: this.auctionClosed,
      winners: this.winners.map((w) => ({ ...w })),
      genesisAssignments: [...this.genesisByOrdinal.values()].map((a) => ({ ...a })),
    };
  }

  static fromJSON(data: OrdinalAllocatorState | string): OrdinalAllocator {
    const state = (typeof data === 'string' ? JSON.parse(data) : data) as OrdinalAllocatorState;
    const allocator = new OrdinalAllocator();
    allocator.nextOrdinarySeq = Math.max(state.nextOrdinarySeq, FIRST_ORDINARY_SEQ);
    for (const entry of state.ordinaryAssignments ?? []) {
      if (entry.ordinarySeq < FIRST_ORDINARY_SEQ) {
        throw new Error(`ordinary sequence ${entry.ordinarySeq} collides with the Genesis reservation`);
      }
      allocator.ordinaryByWallet.set(entry.cloneWallet.toLowerCase(), { ...entry });
    }
    allocator.bids = (state.bids ?? []).map((b) => ({ ...b }));
    allocator.auction = state.auction ? { ...state.auction } : null;
    allocator.auctionClosed = state.auctionClosed ?? false;
    allocator.winners = (state.winners ?? []).map((w) => ({ ...w }));
    for (const assignment of state.genesisAssignments ?? []) {
      requireGenesisOrdinal(assignment.ordinal);
      allocator.genesisByOrdinal.set(assignment.ordinal, { ...assignment });
    }
    return allocator;
  }
}
