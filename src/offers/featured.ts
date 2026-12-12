// offers/featured.ts
// FEATURED CLONE REGISTRY PLACEMENT (mechanism 12; catalog id
// 'featured_placement_block', $15/week prepaid in 4-week blocks).
//
// A clearly labelled sponsored slot on the Featured clones rail of
// the registry directory. Two hard rules live here (catalog copy,
// offers/catalog.ts):
//  - The 'Paid placement' label is INSEPARABLE from the listing:
//    it is a required field on every entry renderFeaturedRail()
//    returns, not an optional decoration.
//  - Placement never alters credential scores, organic ordering,
//    Shield verdicts, or reviews: renderFeaturedRail() returns the
//    organic ordering array itself, unchanged -- the same array,
//    not a re-sorted copy.
// Maximum three featured placements at a time.

export const FEATURED_PLACEMENT_OFFER_ID = 'featured_placement_block';
export const WEEKLY_CENTS = 1_500;
/** One block: four prepaid weeks. */
export const BLOCK_CENTS = 6_000;
export const BLOCK_DAYS = 28;
export const BLOCK_MS = BLOCK_DAYS * 86_400_000;
export const MAX_FEATURED = 3;

/** The label every featured entry carries. Inseparable. */
export const PAID_PLACEMENT_LABEL = 'Paid placement';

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
// PLACEMENTS. A placement runs startsAt .. startsAt + 28 days
// (expiresAt, exclusive). createFeaturedPlacement() computes
// expiresAt; it is never taken from input.
// ------------------------------------------------------------------
export interface FeaturedPlacement {
  cloneWallet: string;
  /** ISO timestamp the block starts. */
  startsAt: string;
  /** ISO timestamp the block expires: startsAt + 28 days. */
  expiresAt: string;
  paymentTxHash: string;
}

export interface FeaturedPlacementInput {
  cloneWallet: string;
  startsAt: string;
  paymentTxHash: string;
}

export function createFeaturedPlacement(input: FeaturedPlacementInput): FeaturedPlacement {
  const startMs = toMs(input.startsAt);
  return {
    cloneWallet: input.cloneWallet,
    startsAt: new Date(startMs).toISOString(),
    expiresAt: new Date(startMs + BLOCK_MS).toISOString(),
    paymentTxHash: input.paymentTxHash,
  };
}

export function isFeaturedActiveAt(placement: FeaturedPlacement, at: TimeInput): boolean {
  const t = toMs(at);
  return t >= toMs(placement.startsAt) && t < toMs(placement.expiresAt);
}

function overlaps(a: FeaturedPlacement, b: FeaturedPlacement): boolean {
  return toMs(a.startsAt) < toMs(b.expiresAt) && toMs(b.startsAt) < toMs(a.expiresAt);
}

export type PlaceFeaturedResult =
  | { ok: true; placements: FeaturedPlacement[] }
  | { ok: false; reason: string };

/** Add a placement to the rail. Refuses:
 *  - a 4th SIMULTANEOUS placement (three already overlap it), and
 *  - an overlapping duplicate for the same clone.
 *  The input list is never mutated; the new list is returned. */
export function placeFeatured(
  existing: readonly FeaturedPlacement[],
  placement: FeaturedPlacement,
): PlaceFeaturedResult {
  const simultaneous = existing.filter((p) => overlaps(p, placement));
  if (simultaneous.some((p) => p.cloneWallet === placement.cloneWallet)) {
    return { ok: false, reason: 'duplicate_featured_clone' };
  }
  if (simultaneous.length >= MAX_FEATURED) {
    return { ok: false, reason: 'featured_capacity_full' };
  }
  return { ok: true, placements: [...existing, placement] };
}

// ------------------------------------------------------------------
// THE RAIL. Featured entries come first, each carrying the Paid
// placement label as a required field; the organic ordering is
// returned UNCHANGED -- the identical array the caller passed in,
// so placement provably never alters organic ordering or scores.
// ------------------------------------------------------------------
export interface FeaturedRailEntry {
  cloneWallet: string;
  label: 'Paid placement';
}

export interface FeaturedRail {
  featured: FeaturedRailEntry[];
  organic: string[];
}

export function renderFeaturedRail(
  placements: readonly FeaturedPlacement[],
  organicOrder: string[],
  at: TimeInput,
): FeaturedRail {
  const featured: FeaturedRailEntry[] = placements
    .filter((p) => isFeaturedActiveAt(p, at))
    .slice()
    .sort((a, b) => toMs(a.startsAt) - toMs(b.startsAt))
    .map((p) => ({ cloneWallet: p.cloneWallet, label: PAID_PLACEMENT_LABEL }));
  // Identity, on purpose: the organic array is returned as-is.
  return { featured, organic: organicOrder };
}
