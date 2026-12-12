// tests/treasury-policy.test.ts
// Billy's caps, enforced at decision time: per-tx $2, hourly $3,
// daily $5, reserve $2, human confirmation above $1, new recipients
// are a human decision, USDC-on-Base only.

import { describe, expect, it } from 'vitest';
import { BASE_CHAIN_ID, USDC_BASE_CONTRACT } from '../src/activation/constants.js';
import {
  BILLY_TREASURY_POLICY,
  SpendLedger,
  TreasuryGate,
  evaluateRecipient,
  type TransferIntent,
} from '../src/treasury/treasuryPolicy.js';

const A = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const B = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const RICH = { balanceMicro: 100_000_000n }; // $100

function intent(to: string, amountMicro: bigint): TransferIntent {
  return { to, token: USDC_BASE_CONTRACT, amountMicro, chainId: BASE_CHAIN_ID };
}

describe('treasury policy', () => {
  it('refuses a single transfer above the $2 per-tx cap', () => {
    const gate = new TreasuryGate(BILLY_TREASURY_POLICY, new SpendLedger());
    const d = gate.authorize(intent(A, 2_500_000n), { ...RICH, humanConfirmed: true, humanApprovedRecipient: true });
    expect(d.allow).toBe(false);
  });

  it('refuses when the hourly cap would be exceeded', () => {
    const gate = new TreasuryGate(BILLY_TREASURY_POLICY, new SpendLedger());
    const ctx = { ...RICH, humanConfirmed: true, humanApprovedRecipient: true };
    expect(gate.authorize(intent(A, 2_000_000n), ctx).allow).toBe(true);
    // $2 already out this hour; another $2 breaches the $3 hourly cap.
    const d = gate.authorize(intent(B, 2_000_000n), ctx);
    expect(d.allow).toBe(false);
    if (!d.allow) expect(d.reason).toContain('hourly cap');
  });

  it('refuses a transfer that would breach the $2 reserve floor', () => {
    const gate = new TreasuryGate(BILLY_TREASURY_POLICY, new SpendLedger());
    const d = gate.authorize(intent(A, 1_000_000n), {
      balanceMicro: 2_500_000n, // $2.50 balance; $1 out leaves $1.50 < $2 reserve
      humanApprovedRecipient: true,
    });
    expect(d.allow).toBe(false);
    if (!d.allow) expect(d.reason).toContain('reserve floor');
  });

  it('holds a first payment to a new recipient for human approval', () => {
    const gate = new TreasuryGate(BILLY_TREASURY_POLICY, new SpendLedger());
    const d = gate.authorize(intent(A, 500_000n), RICH);
    expect(d.allow).toBe(false);
    if (!d.allow) expect(d.hold).toBe('human_recipient_approval');
    expect(gate.authorize(intent(A, 500_000n), { ...RICH, humanApprovedRecipient: true }).allow).toBe(true);
  });

  it('refuses non-USDC tokens and wrong chains', () => {
    const gate = new TreasuryGate(BILLY_TREASURY_POLICY, new SpendLedger());
    const ctx = { ...RICH, humanConfirmed: true, humanApprovedRecipient: true };
    expect(gate.authorize({ ...intent(A, 100_000n), token: B }, ctx).allow).toBe(false);
    expect(gate.authorize({ ...intent(A, 100_000n), chainId: 1 }, ctx).allow).toBe(false);
  });

  it('evaluateRecipient: known set membership decides', () => {
    const known = new Set([A]);
    expect(evaluateRecipient(A, known)).toBe('known');
    expect(evaluateRecipient(B, known)).toBe('human_approval_required');
  });
});
