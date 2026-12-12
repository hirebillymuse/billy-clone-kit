// offers/types.ts
// Shared helpers for the offers layer (the 25 clone-kit
// monetization mechanisms). Everything money-shaped here follows
// the kit's existing conventions: integer cents, floored
// percentages, and the outbound money rule from
// treasury/treasuryPolicy.ts (received-first, received-more)
// wherever an offer pays money out.

/** Percentage of an amount, floored -- the same rounding the
 *  agency ledger uses, so an offer's math can never disagree with
 *  a settlement by a cent. */
export function pctOfCents(amountCents: number, pct: number): number {
  if (amountCents < 0) throw new Error('amount must be non-negative');
  if (pct < 0 || pct > 100) throw new Error('pct must be between 0 and 100');
  return Math.floor((amountCents * pct) / 100);
}

/** Whole USDC cents from a dollar figure in the plan/registry
 *  (registry prices carry at most two decimals). */
export function usdToCents(usd: number): number {
  return Math.round(usd * 100);
}

export function assertPositiveCents(value: number, what: string): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${what} must be a positive integer number of cents`);
  }
}

export function assertNonNegativeCents(value: number, what: string): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${what} must be a non-negative integer number of cents`);
  }
}

/** A payment-purpose code, namespaced so offer revenue can never be
 *  confused with the $5 franchise registration or with clone gross
 *  in any ledger view. */
export function offerPurposeCode(offerId: string): string {
  return `offer:${offerId}`;
}
