// tests/offers-names.test.ts
// Premium Canonical Name Rights (mechanism 4) coverage:
// normalization, premium classification, reserved-name and
// leetspeak anti-impersonation rejection, claim collision, the
// payment requirement, renewal extension, and the
// lapse / grace / reclaim timeline.

import { describe, expect, it } from 'vitest';
import {
  NAME_CLAIM_FEE_CENTS,
  NAME_RENEWAL_FEE_CENTS,
  NameRegistry,
  RESERVED_NAMES,
  classifyName,
  isPremiumName,
  isReservedName,
  normalizeName,
} from '../src/offers/names.js';

const ALICE = '0x1111111111111111111111111111111111111111';
const BOB = '0x2222222222222222222222222222222222222222';
const T0 = '2026-01-01T00:00:00.000Z';

describe('normalization', () => {
  it('lowercases, trims, and collapses internal whitespace to single hyphens', () => {
    expect(normalizeName('  Spark  ')).toBe('spark');
    expect(normalizeName('My   Name')).toBe('my-name');
    expect(normalizeName('ABC123')).toBe('abc123');
    expect(normalizeName('a\t b')).toBe('a-b');
  });

  it('rejects invalid characters and out-of-range lengths', () => {
    expect(() => normalizeName('bad!name')).toThrow(/invalid characters/);
    expect(() => normalizeName('under_score')).toThrow(/invalid characters/);
    expect(() => normalizeName('dot.name')).toThrow(/invalid characters/);
    expect(() => normalizeName('')).toThrow();
    expect(() => normalizeName('   ')).toThrow();
    expect(() => normalizeName('a'.repeat(33))).toThrow(/1\.\.32/);
    expect(normalizeName('a'.repeat(32))).toBe('a'.repeat(32));
  });
});

describe('premium classification', () => {
  it('short names are premium; longer names are standard', () => {
    expect(isPremiumName('spark')).toBe(true); // 5 chars, one word
    expect(isPremiumName('nova')).toBe(true);
    expect(isPremiumName('a-b')).toBe(true); // total length <= 5
    expect(isPremiumName('longername')).toBe(false);
    expect(isPremiumName('two-words')).toBe(false);
    expect(classifyName('spark')).toBe('premium');
    expect(classifyName('longername')).toBe('standard');
    expect(classifyName('bad!')).toBe('invalid');
    expect(classifyName('')).toBe('invalid');
  });

  it('the fees match the catalog: $99 claim, $24/year renewal', () => {
    expect(NAME_CLAIM_FEE_CENTS).toBe(9_900);
    expect(NAME_RENEWAL_FEE_CENTS).toBe(2_400);
  });
});

describe('reserved names and anti-impersonation', () => {
  it('every reserved name is reserved, case-insensitively', () => {
    for (const name of RESERVED_NAMES) {
      expect(isReservedName(name)).toBe(true);
      expect(classifyName(name.toUpperCase())).toBe('reserved');
    }
    expect(classifyName('billy')).toBe('reserved');
    expect(classifyName('support')).toBe('reserved');
  });

  it('separator variants of a reserved name are reserved', () => {
    expect(classifyName('billy-muse')).toBe('reserved');
    expect(classifyName('billy_muse')).toBe('reserved');
    expect(classifyName('billy.muse')).toBe('reserved');
    expect(classifyName('billymuse')).toBe('reserved');
    expect(classifyName('BILLY MUSE')).toBe('reserved');
  });

  it('leetspeak-folded variants of billy (and other reserved names) are reserved', () => {
    expect(classifyName('b1lly')).toBe('reserved'); // 1 folds back to the i in billy
    expect(classifyName('B1LLY')).toBe('reserved');
    expect(classifyName('b1lly-muse')).toBe('reserved');
    expect(classifyName('adm1n')).toBe('reserved');
    expect(classifyName('5hield')).toBe('reserved');
    expect(classifyName('0racle')).toBe('reserved');
    // A merely similar, non-reserved name is untouched:
    expect(classifyName('billyx')).toBe('standard');
    expect(classifyName('willow')).toBe('standard');
  });

  it('a reserved name cannot be claimed', () => {
    const registry = new NameRegistry();
    expect(() => registry.claim('billy', ALICE, '0xpay', T0)).toThrow(/reserved/);
    expect(() => registry.claim('b1lly', ALICE, '0xpay', T0)).toThrow(/reserved/);
    expect(() => registry.claim('billy_muse', ALICE, '0xpay', T0)).toThrow(/reserved/);
  });
});

describe('claims', () => {
  it('a premium claim requires a confirmed payment reference and runs 365 days', () => {
    const registry = new NameRegistry();
    expect(() => registry.claim('spark', ALICE, '', T0)).toThrow(/paymentTxHash/);
    const record = registry.claim(' Spark ', ALICE, '0xpay1', T0);
    expect(record.name).toBe('spark');
    expect(record.cloneWallet).toBe(ALICE);
    expect(record.claimedAt).toBe(T0);
    expect(record.expiresAt).toBe('2027-01-01T00:00:00.000Z');
    expect(registry.statusOf('spark', T0)).toBe('active');
    expect(registry.ownerOf('spark', T0)).toBe(ALICE);
  });

  it('standard names are not sold under this offer', () => {
    const registry = new NameRegistry();
    expect(() => registry.claim('longername', ALICE, '0xpay', T0)).toThrow(/standard/);
  });

  it('claim collision: another wallet cannot take an active name, nor the same wallet twice', () => {
    const registry = new NameRegistry();
    registry.claim('spark', ALICE, '0xpay1', T0);
    expect(() => registry.claim('spark', BOB, '0xpay2', '2026-06-01T00:00:00.000Z')).toThrow(/another wallet/);
    expect(() => registry.claim('SPARK', ALICE, '0xpay2', '2026-06-01T00:00:00.000Z')).toThrow(/already claimed/);
    // A different name is unaffected:
    expect(registry.claim('nova', BOB, '0xpay3', T0).cloneWallet).toBe(BOB);
  });
});

describe('renewal', () => {
  it('extends expiry by 365 days from max(now, current expiry) -- early renewal never shortens', () => {
    const registry = new NameRegistry();
    registry.claim('spark', ALICE, '0xpay1', T0); // expires 2027-01-01
    const renewed = registry.renew('spark', ALICE, '2026-06-01T00:00:00.000Z');
    expect(renewed.expiresAt).toBe('2028-01-01T00:00:00.000Z'); // from the 2027 expiry, not from June
  });

  it('renewal during grace extends from the renewal date', () => {
    const registry = new NameRegistry();
    registry.claim('spark', ALICE, '0xpay1', T0); // expires 2027-01-01
    const renewed = registry.renew('spark', ALICE, '2027-01-15T00:00:00.000Z'); // inside grace
    expect(renewed.expiresAt).toBe('2028-01-15T00:00:00.000Z');
    expect(registry.statusOf('spark', '2027-06-01T00:00:00.000Z')).toBe('active');
  });

  it('only the owning wallet can renew, and an unclaimed name cannot be renewed', () => {
    const registry = new NameRegistry();
    registry.claim('spark', ALICE, '0xpay1', T0);
    expect(() => registry.renew('spark', BOB, '2026-06-01T00:00:00.000Z')).toThrow(/different wallet/);
    expect(() => registry.renew('nova', ALICE, '2026-06-01T00:00:00.000Z')).toThrow(/not claimed/);
  });
});

describe('lapse / grace / reclaim timeline', () => {
  it('active -> grace (still owned, unclaimable by others) -> lapsed (claimable again)', () => {
    const registry = new NameRegistry();
    registry.claim('spark', ALICE, '0xpay1', T0); // expires 2027-01-01, grace to 2027-01-31
    expect(registry.statusOf('spark', '2026-12-31T00:00:00.000Z')).toBe('active');
    expect(registry.statusOf('spark', '2027-01-01T00:00:00.000Z')).toBe('grace');
    expect(registry.statusOf('spark', '2027-01-30T00:00:00.000Z')).toBe('grace');
    // Still owned during grace: Bob cannot take it, Alice still owns it.
    expect(registry.ownerOf('spark', '2027-01-15T00:00:00.000Z')).toBe(ALICE);
    expect(() => registry.claim('spark', BOB, '0xpay2', '2027-01-15T00:00:00.000Z')).toThrow(/another wallet/);
    // After grace: lapsed, unowned, and no longer renewable by Alice.
    expect(registry.statusOf('spark', '2027-01-31T00:00:00.000Z')).toBe('lapsed');
    expect(registry.ownerOf('spark', '2027-02-01T00:00:00.000Z')).toBeNull();
    expect(() => registry.renew('spark', ALICE, '2027-02-01T00:00:00.000Z')).toThrow(/grace period/);
    // Bob can now claim it, on a fresh 365-day term.
    const reclaimed = registry.claim('spark', BOB, '0xpay2', '2027-02-01T00:00:00.000Z');
    expect(reclaimed.cloneWallet).toBe(BOB);
    expect(reclaimed.expiresAt).toBe('2028-02-01T00:00:00.000Z');
    expect(registry.statusOf('spark', '2027-02-02T00:00:00.000Z')).toBe('active');
  });

  it('an unclaimed name reports unclaimed, and state round-trips', () => {
    const registry = new NameRegistry();
    expect(registry.statusOf('spark', T0)).toBe('unclaimed');
    registry.claim('spark', ALICE, '0xpay1', T0);
    const restored = NameRegistry.fromJSON(JSON.stringify(registry.toJSON()));
    expect(restored.ownerOf('spark', T0)).toBe(ALICE);
    expect(restored.recordOf('spark')?.expiresAt).toBe('2027-01-01T00:00:00.000Z');
  });
});
