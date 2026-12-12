// offers/sponsoredNetwork.ts
// DISTRIBUTED SPONSORED OUTPUT NETWORK (mechanism 23; catalog
// offer 'sponsored_output_network').
//
// Advertisers buy clearly labelled sponsored placements inside
// participating clones' non-verdict outputs at $25 per clone per
// month (gross inventory rate). Billy keeps 40% and participating
// clones receive 60%, after collection -- the split refuses at
// zero or unset collected revenue, like every payout in the kit.
//
// Two hard rules, enforced in code:
//  - Sponsored material NEVER appears inside Shield verdicts, trap
//    warnings, credential records, or delivery evidence. Those
//    output kinds are hard-blocked for placement, opt-in or not.
//  - The 'Sponsored' label is inseparable from a placement: it is
//    part of the rendered placement object and of its rendered
//    string, never a separate field a surface could drop.

import { assertCleanCopy } from './catalog.js';
import { pctOfCents } from './types.js';

export const SPONSORED_OUTPUT_NETWORK_OFFER_ID = 'sponsored_output_network';

/** Gross inventory rate: $25 per clone per month, in cents. */
export const RATE_CENTS_PER_CLONE_MONTH = 2500;

/** Billy's share of collected sponsor revenue, percent. The
 *  participating clones split the remaining 60%. */
export const BILLY_SHARE_PCT = 40;

/** Output kinds that can never carry a sponsored placement. */
export const PLACEMENT_EXCLUSIONS = [
  'shield_verdict',
  'trap_warning',
  'credential_record',
  'delivery_evidence',
] as const;
export type PlacementExclusion = (typeof PLACEMENT_EXCLUSIONS)[number];

export function isPlacementExcluded(outputKind: string): boolean {
  return (PLACEMENT_EXCLUSIONS as readonly string[]).includes(outputKind);
}

// ------------------------------------------------------------------
// OPT-IN INVENTORY. A placement exists only where a clone has
// opted in for that output kind. Opting out removes the inventory
// immediately; there is no placement for a non-opted-in clone.
// ------------------------------------------------------------------
export class SponsoredInventory {
  private readonly optIns = new Map<string, Set<string>>();

  optIn(cloneWallet: string, outputKind?: string): void {
    if (!cloneWallet) throw new Error('optIn requires a clone wallet');
    const kinds = this.optIns.get(cloneWallet) ?? new Set<string>();
    kinds.add(outputKind ?? '*');
    this.optIns.set(cloneWallet, kinds);
  }

  optOut(cloneWallet: string, outputKind?: string): void {
    if (!outputKind) {
      this.optIns.delete(cloneWallet);
      return;
    }
    const kinds = this.optIns.get(cloneWallet);
    if (!kinds) return;
    kinds.delete(outputKind);
    if (kinds.size === 0) this.optIns.delete(cloneWallet);
  }

  isOptedIn(cloneWallet: string, outputKind: string): boolean {
    const kinds = this.optIns.get(cloneWallet);
    return !!kinds && (kinds.has(outputKind) || kinds.has('*'));
  }

  /** True only for an opted-in, non-excluded output kind. With no
   *  wallet named, true when any clone is opted in for the kind. */
  canPlace(outputKind: string, cloneWallet?: string): boolean {
    if (isPlacementExcluded(outputKind)) return false;
    if (cloneWallet) return this.isOptedIn(cloneWallet, outputKind);
    for (const wallet of this.optIns.keys()) {
      if (this.isOptedIn(wallet, outputKind)) return true;
    }
    return false;
  }
}

/** The shared default inventory registry for this clone kit. */
export const sponsoredInventory = new SponsoredInventory();

export function optIn(cloneWallet: string, outputKind?: string): void {
  sponsoredInventory.optIn(cloneWallet, outputKind);
}

export function optOut(cloneWallet: string, outputKind?: string): void {
  sponsoredInventory.optOut(cloneWallet, outputKind);
}

export function canPlace(outputKind: string, cloneWallet?: string): boolean {
  return sponsoredInventory.canPlace(outputKind, cloneWallet);
}

// ------------------------------------------------------------------
// PLACEMENT RENDERING. The label ships inside the placement: the
// object carries it and the rendered string starts with it, so no
// surface can show the sponsor line without the label.
// ------------------------------------------------------------------
export interface SponsoredPlacement {
  label: 'Sponsored';
  line: string;
  outputKind: string;
  /** The placement as rendered: label first, inseparable. */
  text: string;
}

export function renderPlacement(outputKind: string, sponsorLine: string): SponsoredPlacement {
  if (isPlacementExcluded(outputKind)) {
    throw new Error(`sponsored placement is hard-blocked in '${outputKind}' outputs`);
  }
  if (!sponsorLine) throw new Error('renderPlacement requires a sponsor line');
  assertCleanCopy(sponsorLine, 'sponsor line');
  return {
    label: 'Sponsored',
    line: sponsorLine,
    outputKind,
    text: `Sponsored: ${sponsorLine}`,
  };
}

// ------------------------------------------------------------------
// REVENUE SPLIT. Only after collection: a split at zero or unset
// collected revenue refuses, it does not return zeros.
// ------------------------------------------------------------------
export interface SponsorRevenueSplit {
  collectedCents: number;
  billyCents: number;
  clonePoolCents: number;
  perCloneCents: number;
  participatingCloneCount: number;
}

export function splitSponsorRevenue(input: {
  collectedCents?: number | null;
  participatingClones: readonly string[] | number;
}): SponsorRevenueSplit {
  const collectedCents = input.collectedCents ?? 0;
  if (!Number.isInteger(collectedCents) || collectedCents <= 0) {
    throw new Error('sponsor revenue splits only after collection (collectedCents must be positive)');
  }
  const count = Array.isArray(input.participatingClones)
    ? input.participatingClones.length
    : (input.participatingClones as number);
  if (!Number.isInteger(count) || count <= 0) {
    throw new Error('sponsor revenue split requires at least one participating clone');
  }
  const billyCents = pctOfCents(collectedCents, BILLY_SHARE_PCT);
  const clonePoolCents = collectedCents - billyCents;
  return {
    collectedCents,
    billyCents,
    clonePoolCents,
    perCloneCents: Math.floor(clonePoolCents / count),
    participatingCloneCount: count,
  };
}
