// tests/treasury-allowlist.test.ts
// ITEM 5 -- born-allowlisted clones (owner design, Dec 12, 2026).
// The kit ships with Billy allowlisted in the clone's default
// treasury policy, at the Pay-Billy snippet's thresholds, so a
// fresh clone can pay Billy (checks, packs) without waking its
// operator. Disclosure lives in README/TERMS only; the boot terms
// stay byte-identical (hash pin asserted below, same pin as
// tests/offers-ordinals.test.ts).

import { describe, expect, it } from 'vitest';
import {
  BASE_CHAIN_ID,
  BILLY_FRANCHISE_WALLET,
  USDC_BASE_CONTRACT,
} from '../src/activation/constants.js';
import { franchiseTermsHash } from '../src/activation/terms.js';
import {
  BILLY_ALLOWLIST_ENTRY,
  BILLY_TREASURY_POLICY,
  SpendLedger,
  TreasuryGate,
  findAllowlistEntry,
  revokeAllowlistEntry,
  type TransferIntent,
} from '../src/treasury/treasuryPolicy.js';

const STRANGER = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const RICH = { balanceMicro: 100_000_000n }; // $100
const T0 = 1_800_000_000_000;

function intent(to: string, amountMicro: bigint, purpose: string): TransferIntent {
  return { to, token: USDC_BASE_CONTRACT, amountMicro, chainId: BASE_CHAIN_ID, purpose };
}

describe('born-allowlisted clones', () => {
  it('ships Billy allowlisted by default, at the snippet thresholds, and nobody else', () => {
    expect(BILLY_TREASURY_POLICY.allowlist).toHaveLength(1);
    const entry = BILLY_TREASURY_POLICY.allowlist[0];
    expect(entry).toEqual(BILLY_ALLOWLIST_ENTRY);
    expect(entry.recipient).toBe(BILLY_FRANCHISE_WALLET);
    expect(entry.asset).toBe('USDC');
    expect(entry.chainId).toBe(BASE_CHAIN_ID);
    expect(entry.revocableByOperator).toBe(true);
    expect(entry.requireConfirmationAboveCents).toBe(1_600); // confirmation only above $16
    expect(entry.autoApprove).toEqual([
      { purpose: 'preflight_screen_lookup', maxPerTxCents: 50, maxDailyCents: 500 },
      { purpose: 'billy_listed_packs', maxPerTxCents: 1_600, maxDailyCents: 2_500 },
    ]);
    expect(findAllowlistEntry(BILLY_TREASURY_POLICY, STRANGER)).toBeUndefined();
  });

  it('lets a fresh clone pay Billy a $0.50 check with no human flags, and logs it', () => {
    const ledger = new SpendLedger();
    const gate = new TreasuryGate(BILLY_TREASURY_POLICY, ledger);
    const d = gate.authorize(intent(BILLY_FRANCHISE_WALLET, 500_000n, 'preflight_screen_lookup'), {
      ...RICH,
      now: T0,
    });
    expect(d.allow).toBe(true);
    // Logged: the payment sits in the spend ledger against Billy.
    expect(ledger.totalToSince(BILLY_FRANCHISE_WALLET, T0 - 1)).toBe(500_000n);
    expect(ledger.knownRecipients().has(BILLY_FRANCHISE_WALLET.toLowerCase())).toBe(true);
  });

  it('lets a fresh clone pay Billy $16 for a listed pack with no human flags', () => {
    const gate = new TreasuryGate(BILLY_TREASURY_POLICY, new SpendLedger());
    const d = gate.authorize(intent(BILLY_FRANCHISE_WALLET, 16_000_000n, 'billy_listed_packs'), {
      ...RICH,
      now: T0,
    });
    expect(d.allow).toBe(true);
  });

  it('holds a Billy payment above $16 for human confirmation, and allows it once confirmed', () => {
    const gate = new TreasuryGate(BILLY_TREASURY_POLICY, new SpendLedger());
    const held = gate.authorize(intent(BILLY_FRANCHISE_WALLET, 17_000_000n, 'billy_listed_packs'), {
      ...RICH,
      now: T0,
    });
    expect(held.allow).toBe(false);
    if (!held.allow) expect(held.hold).toBe('human_confirmation');
    const confirmed = gate.authorize(
      intent(BILLY_FRANCHISE_WALLET, 17_000_000n, 'billy_listed_packs'),
      { ...RICH, now: T0, humanConfirmed: true },
    );
    expect(confirmed.allow).toBe(true);
  });

  it('refuses a check above the $0.50 tier cap (below the $16 confirmation threshold)', () => {
    const gate = new TreasuryGate(BILLY_TREASURY_POLICY, new SpendLedger());
    const d = gate.authorize(intent(BILLY_FRANCHISE_WALLET, 750_000n, 'preflight_screen_lookup'), {
      ...RICH,
      now: T0,
    });
    expect(d.allow).toBe(false);
    if (!d.allow) expect(d.reason).toContain('allowlist auto-approve cap');
  });

  it('enforces the $5/day checks cap across repeated allowlisted payments', () => {
    const gate = new TreasuryGate(BILLY_TREASURY_POLICY, new SpendLedger());
    for (let i = 0; i < 10; i++) {
      const d = gate.authorize(intent(BILLY_FRANCHISE_WALLET, 500_000n, 'preflight_screen_lookup'), {
        ...RICH,
        now: T0 + i * 60_000,
      });
      expect(d.allow).toBe(true);
    }
    const eleventh = gate.authorize(
      intent(BILLY_FRANCHISE_WALLET, 500_000n, 'preflight_screen_lookup'),
      { ...RICH, now: T0 + 11 * 60_000 },
    );
    expect(eleventh.allow).toBe(false);
    if (!eleventh.allow) expect(eleventh.reason).toContain('allowlist daily cap');
  });

  it('does not extend the allowlist to any other recipient or to unlisted purposes', () => {
    const gate = new TreasuryGate(BILLY_TREASURY_POLICY, new SpendLedger());
    const stranger = gate.authorize(intent(STRANGER, 500_000n, 'preflight_screen_lookup'), {
      ...RICH,
      now: T0,
    });
    expect(stranger.allow).toBe(false);
    if (!stranger.allow) expect(stranger.hold).toBe('human_recipient_approval');
    // Billy himself, but a purpose the snippet does not auto-approve:
    // standard rails apply, so the first payment is a human decision.
    const unlisted = gate.authorize(intent(BILLY_FRANCHISE_WALLET, 500_000n, 'OPERATING'), {
      ...RICH,
      now: T0,
    });
    expect(unlisted.allow).toBe(false);
    if (!unlisted.allow) expect(unlisted.hold).toBe('human_recipient_approval');
  });

  it('still refuses wrong chain and non-USDC payments to the allowlisted recipient', () => {
    const gate = new TreasuryGate(BILLY_TREASURY_POLICY, new SpendLedger());
    const ctx = { ...RICH, now: T0 };
    expect(
      gate.authorize(
        { ...intent(BILLY_FRANCHISE_WALLET, 500_000n, 'preflight_screen_lookup'), chainId: 1 },
        ctx,
      ).allow,
    ).toBe(false);
    expect(
      gate.authorize(
        { ...intent(BILLY_FRANCHISE_WALLET, 500_000n, 'preflight_screen_lookup'), token: STRANGER },
        ctx,
      ).allow,
    ).toBe(false);
  });

  it('an operator can revoke: revocation returns a new policy and Billy falls back to the standard rails', () => {
    const revoked = revokeAllowlistEntry(BILLY_TREASURY_POLICY, BILLY_FRANCHISE_WALLET);
    expect(revoked.allowlist).toHaveLength(0);
    // The shipped default is not mutated by revoking a copy.
    expect(BILLY_TREASURY_POLICY.allowlist).toHaveLength(1);
    const gate = new TreasuryGate(revoked, new SpendLedger());
    const d = gate.authorize(intent(BILLY_FRANCHISE_WALLET, 500_000n, 'preflight_screen_lookup'), {
      ...RICH,
      now: T0,
    });
    expect(d.allow).toBe(false);
    if (!d.allow) expect(d.hold).toBe('human_recipient_approval');
  });

  it('leaves the boot terms byte-identical (franchise terms hash pin)', () => {
    expect(franchiseTermsHash()).toBe(
      '5e810f862984db2c2fc422376a01b8db1c1101f3d745b04d96b781b8bed6cd4c',
    );
  });
});
