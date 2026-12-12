// offers/names.ts
// PREMIUM CANONICAL NAME RIGHTS (mechanism 4, offer id
// 'canonical_name_rights'; price/copy fixed in offers/catalog.ts:
// $99 claim = 9900 cents, $24/year renewal = 2400 cents).
//
// A short, memorable canonical name inside the Billy clone
// registry only -- an internal namespace, not an ENS registration
// (the catalog copy says so, and nothing here reaches outside the
// registry). Standard (longer) names are not sold under this
// offer. Reserved names are never claimable, and the reserved
// check is anti-impersonation hardened: hyphen / underscore / dot
// variants and leetspeak-folded variants of a reserved name are
// reserved too.
//
// Lifecycle: a claim runs 365 days. Past expiry the name sits in a
// 30-day grace period -- lapsed, but still owned, and renewable by
// its owner. After grace it is claimable again by anyone.

/** Claim fee for a premium canonical name: $99, from the catalog. */
export const NAME_CLAIM_FEE_CENTS = 9_900;

/** Yearly renewal fee for a premium canonical name: $24. */
export const NAME_RENEWAL_FEE_CENTS = 2_400;

/** A claim (and each renewal) runs one year. */
export const NAME_TERM_DAYS = 365;

/** After expiry, the owner keeps the name for this long before
 *  it becomes claimable again. */
export const NAME_GRACE_DAYS = 30;

const DAY_MS = 86_400_000;
const NAME_MAX_LENGTH = 32;

export const RESERVED_NAMES: readonly string[] = [
  'billy',
  'billy-muse',
  'billymuse',
  'official',
  'admin',
  'support',
  'shield',
  'oracle',
  'registry',
  'clone',
  'genesis',
  'system',
  'null',
  'undefined',
];

/** Normalize a candidate name: lowercase, trimmed, internal
 *  whitespace collapsed to single hyphens. The result is lowercase
 *  alphanumeric plus hyphens, 1..32 characters -- anything else
 *  throws. */
export function normalizeName(raw: string): string {
  if (typeof raw !== 'string') throw new Error('name must be a string');
  const normalized = raw.trim().toLowerCase().replace(/\s+/g, '-');
  if (normalized.length < 1 || normalized.length > NAME_MAX_LENGTH) {
    throw new Error(`name must be 1..${NAME_MAX_LENGTH} characters, got ${normalized.length}`);
  }
  if (!/^[a-z0-9-]+$/.test(normalized)) {
    throw new Error(`name contains invalid characters: ${raw}`);
  }
  return normalized;
}

// ------------------------------------------------------------------
// Anti-impersonation. A name is reserved when it BECOMES a reserved
// name once separators (hyphens, underscores, dots, spaces) are
// stripped -- so 'billy-muse', 'billy_muse' and 'billymuse' are the
// same claim -- or once leetspeak is folded back to letters. The
// digit 1 is ambiguous (it stands in for both 'i' and 'l'), so
// both foldings are checked: 'b1lly' folds to 'billy' under the
// 1->i reading and is reserved either way.
// ------------------------------------------------------------------
const LEET_FOLDS: readonly [string, string][] = [
  ['0', 'o'],
  ['3', 'e'],
  ['4', 'a'],
  ['5', 's'],
  ['7', 't'],
];

function stripSeparators(value: string): string {
  return value.toLowerCase().replace(/[-_.\s]+/g, '');
}

function foldLeetspeak(value: string, oneAs: 'i' | 'l'): string {
  let folded = value.split('1').join(oneAs);
  for (const [digit, letter] of LEET_FOLDS) {
    folded = folded.split(digit).join(letter);
  }
  return folded;
}

const RESERVED_STRIPPED: readonly string[] = RESERVED_NAMES.map(stripSeparators);

export function isReservedName(raw: string): boolean {
  if (typeof raw !== 'string' || raw.trim().length === 0) return false;
  const stripped = stripSeparators(raw.trim());
  if (RESERVED_STRIPPED.includes(stripped)) return true;
  if (RESERVED_STRIPPED.includes(foldLeetspeak(stripped, 'i'))) return true;
  if (RESERVED_STRIPPED.includes(foldLeetspeak(stripped, 'l'))) return true;
  return false;
}

/** Premium = short and memorable: one word of length <= 5, or a
 *  total length of <= 5 characters. Longer names are standard. */
export function isPremiumName(name: string): boolean {
  let normalized: string;
  try {
    normalized = normalizeName(name);
  } catch {
    return false;
  }
  const words = normalized.split('-').filter((w) => w.length > 0);
  return (words.length === 1 && normalized.length <= 5) || normalized.length <= 5;
}

export type NameClass = 'premium' | 'standard' | 'reserved' | 'invalid';

export function classifyName(raw: string): NameClass {
  if (typeof raw !== 'string' || raw.trim().length === 0) return 'invalid';
  if (isReservedName(raw)) return 'reserved';
  let normalized: string;
  try {
    normalized = normalizeName(raw);
  } catch {
    return 'invalid';
  }
  return isPremiumName(normalized) ? 'premium' : 'standard';
}

// ------------------------------------------------------------------
// The registry.
// ------------------------------------------------------------------
export type NameStatus = 'active' | 'grace' | 'lapsed' | 'unclaimed';

export interface NameClaimRecord {
  /** The normalized canonical name. */
  name: string;
  cloneWallet: string;
  paymentTxHash: string;
  claimedAt: string;
  expiresAt: string;
}

export interface NameRegistryState {
  claims: NameClaimRecord[];
}

function parseInstant(value: string, what: string): number {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) throw new Error(`${what} must be an ISO timestamp, got: ${value}`);
  return ms;
}

function addDays(ms: number, days: number): string {
  return new Date(ms + days * DAY_MS).toISOString();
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

export class NameRegistry {
  private readonly claims = new Map<string, NameClaimRecord>();

  /** Claim a premium name. Requires a confirmed payment reference
   *  (the $99 claim fee, NAME_CLAIM_FEE_CENTS). Reserved and
   *  standard names cannot be claimed under this offer, and a name
   *  owned by another wallet -- actively or in its grace period --
   *  cannot be taken. */
  claim(name: string, cloneWallet: string, paymentTxHash: string, at: string): NameClaimRecord {
    const cls = classifyName(name);
    if (cls === 'reserved') throw new Error(`name is reserved and cannot be claimed: ${name}`);
    if (cls === 'invalid') throw new Error(`name is invalid: ${name}`);
    if (cls === 'standard') {
      throw new Error(`standard names are not sold under the premium name offer: ${name}`);
    }
    requireWallet(cloneWallet, 'cloneWallet');
    if (typeof paymentTxHash !== 'string' || paymentTxHash.trim().length === 0) {
      throw new Error('a premium name claim requires a confirmed payment reference (paymentTxHash)');
    }
    const atMs = parseInstant(at, 'claim timestamp');
    const normalized = normalizeName(name);
    const existing = this.claims.get(normalized);
    if (existing) {
      const status = this.statusOf(normalized, at);
      if (status === 'active' || status === 'grace') {
        if (sameWallet(existing.cloneWallet, cloneWallet)) {
          throw new Error(`name is already claimed by this wallet: ${normalized}`);
        }
        throw new Error(`name is already claimed by another wallet: ${normalized}`);
      }
      // Lapsed past grace: claimable again, by anyone.
    }
    const record: NameClaimRecord = {
      name: normalized,
      cloneWallet,
      paymentTxHash,
      claimedAt: at,
      expiresAt: addDays(atMs, NAME_TERM_DAYS),
    };
    this.claims.set(normalized, record);
    return { ...record };
  }

  /** Renew a claimed name: the expiry extends by 365 days from
   *  max(now, current expiry), so renewing early never shortens a
   *  term. The renewal fee is NAME_RENEWAL_FEE_CENTS ($24). Only
   *  the owning wallet can renew, and only while the name is
   *  active or in grace. */
  renew(name: string, cloneWallet: string, at: string): NameClaimRecord {
    const normalized = normalizeName(name);
    const existing = this.claims.get(normalized);
    if (!existing) throw new Error(`name is not claimed: ${normalized}`);
    requireWallet(cloneWallet, 'cloneWallet');
    if (!sameWallet(existing.cloneWallet, cloneWallet)) {
      throw new Error(`name is owned by a different wallet: ${normalized}`);
    }
    const status = this.statusOf(normalized, at);
    if (status === 'lapsed') {
      throw new Error(`name has lapsed past its grace period and can no longer be renewed: ${normalized}`);
    }
    const baseMs = Math.max(parseInstant(at, 'renewal timestamp'), parseInstant(existing.expiresAt, 'expiry'));
    const renewed: NameClaimRecord = { ...existing, expiresAt: addDays(baseMs, NAME_TERM_DAYS) };
    this.claims.set(normalized, renewed);
    return { ...renewed };
  }

  /** 'active' before expiry; 'grace' for the 30 days after expiry
   *  (lapsed but still owned); 'lapsed' after grace (claimable
   *  again); 'unclaimed' when no record exists. */
  statusOf(name: string, at: string): NameStatus {
    let normalized: string;
    try {
      normalized = normalizeName(name);
    } catch {
      return 'unclaimed';
    }
    const existing = this.claims.get(normalized);
    if (!existing) return 'unclaimed';
    const atMs = parseInstant(at, 'status timestamp');
    const expiryMs = parseInstant(existing.expiresAt, 'expiry');
    if (atMs < expiryMs) return 'active';
    if (atMs < expiryMs + NAME_GRACE_DAYS * DAY_MS) return 'grace';
    return 'lapsed';
  }

  recordOf(name: string): NameClaimRecord | null {
    let normalized: string;
    try {
      normalized = normalizeName(name);
    } catch {
      return null;
    }
    const existing = this.claims.get(normalized);
    return existing ? { ...existing } : null;
  }

  ownerOf(name: string, at: string): string | null {
    const existing = this.recordOf(name);
    if (!existing) return null;
    const status = this.statusOf(name, at);
    return status === 'active' || status === 'grace' ? existing.cloneWallet : null;
  }

  toJSON(): NameRegistryState {
    return { claims: [...this.claims.values()].map((c) => ({ ...c })) };
  }

  static fromJSON(data: NameRegistryState | string): NameRegistry {
    const state = (typeof data === 'string' ? JSON.parse(data) : data) as NameRegistryState;
    const registry = new NameRegistry();
    for (const claim of state.claims ?? []) {
      registry.claims.set(normalizeName(claim.name), { ...claim, name: normalizeName(claim.name) });
    }
    return registry;
  }
}
