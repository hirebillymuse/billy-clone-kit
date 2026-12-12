// offers/inferenceGateway.ts
// Prepaid Inference Gateway (catalog mechanism 22, offer
// 'inference_gateway'): a clone buys prepaid inference credits
// through Billy's gateway, calls route across approved providers
// under the clone's own spending policy, usage is metered and
// recorded, and the margin over provider cost is a disclosed 25%.
// Credits are prepaid only -- a debit that exceeds the prepaid
// balance is refused in full, so Billy never fronts inference
// costs and no credit is ever extended.
//
// All money is integer cents. The margin on a call is the provider
// cost plus 25%, with the margin itself rounded up to whole cents.

import { assertNonNegativeCents, assertPositiveCents } from './types.js';

export const OFFER_ID = 'inference_gateway' as const;
export const INFERENCE_GATEWAY_OFFER_ID = OFFER_ID;

/** Disclosed margin over provider cost, percent. Matches
 *  catalog.ts mechanism 22 (pct 25). */
export const MARGIN_PCT = 25;

/** The exact disclosure a buyer sees before purchase. */
export function marginDisclosure(): string {
  return 'Gateway margin: 25% over provider cost, disclosed before purchase. Credits are prepaid; no credit is extended.';
}

// ------------------------------------------------------------------
// PROVIDER ROUTING. A placeholder table of approved providers; the
// host supplies live health and its own provider configuration.
// Both entries carry cost multiplier 1 until the host configures
// real providers.
// ------------------------------------------------------------------

export interface GatewayProvider {
  id: string;
  costMultiplier: number;
}

export const PROVIDERS: readonly GatewayProvider[] = [
  { id: 'primary', costMultiplier: 1 },
  { id: 'fallback', costMultiplier: 1 },
];

export interface ProviderHealth {
  id: string;
  up: boolean;
}

/** Pick the first healthy approved provider, in PROVIDERS order.
 *  Health entries for ids that are not approved providers are
 *  ignored. Throws when no approved provider is healthy. */
export function route(providerHealth: readonly ProviderHealth[]): GatewayProvider {
  for (const provider of PROVIDERS) {
    const health = providerHealth.find((h) => h.id === provider.id);
    if (health?.up) return provider;
  }
  throw new Error('no healthy approved inference provider available');
}

export const routeProvider = route;

// ------------------------------------------------------------------
// SPENDING POLICY. Per wallet, set by the clone operator: a cap on
// the charged amount of any single call, and a cap on the charged
// total per day (the sum of that wallet's usage records for the
// day of the call). A debit that would breach either cap is
// refused in full.
// ------------------------------------------------------------------

export interface SpendingPolicy {
  maxPerCallCents?: number;
  maxDailyCents?: number;
}

export interface UsageRecord {
  wallet: string;
  provider: string;
  providerCostCents: number;
  chargedCents: number;
  marginCents: number;
  /** ISO timestamp of the usage. */
  at: string;
}

export interface DebitResult {
  chargedCents: number;
  marginCents: number;
  balanceAfter: number;
}

/** The margin on one call: 25% of provider cost, rounded up to
 *  whole cents. */
export function marginForCostCents(providerCostCents: number): number {
  assertNonNegativeCents(providerCostCents, 'provider cost');
  return Math.ceil((providerCostCents * MARGIN_PCT) / 100);
}

/** Prepaid balances, usage metering, and policy enforcement for
 *  the gateway. In-memory in this kit build; a production clone
 *  persists balances and usage next to its activation receipt. */
export class PrepaidLedger {
  private readonly balances = new Map<string, number>();
  private readonly policies = new Map<string, SpendingPolicy>();
  readonly usageRecords: UsageRecord[] = [];

  /** Add prepaid credits. A payment reference (on-chain tx hash or
   *  venue ledger entry id) is required -- unreferenced credits are
   *  never booked. Returns the new balance. */
  credit(cloneWallet: string, cents: number, paymentTxHash: string): number {
    if (!paymentTxHash || paymentTxHash.trim() === '') {
      throw new Error('payment reference (paymentTxHash) is required to credit prepaid inference');
    }
    assertPositiveCents(cents, 'credit');
    const balanceAfter = this.balanceOf(cloneWallet) + cents;
    this.balances.set(cloneWallet, balanceAfter);
    return balanceAfter;
  }

  balanceOf(wallet: string): number {
    return this.balances.get(wallet) ?? 0;
  }

  /** Set (or replace) a wallet's spending policy. */
  setPolicy(wallet: string, policy: SpendingPolicy): void {
    if (policy.maxPerCallCents !== undefined) {
      assertNonNegativeCents(policy.maxPerCallCents, 'max per-call policy');
    }
    if (policy.maxDailyCents !== undefined) {
      assertNonNegativeCents(policy.maxDailyCents, 'max daily policy');
    }
    this.policies.set(wallet, { ...policy });
  }

  policyOf(wallet: string): SpendingPolicy | undefined {
    const policy = this.policies.get(wallet);
    return policy ? { ...policy } : undefined;
  }

  /** Debit one inference call: the clone is charged the provider
   *  cost plus the disclosed 25% margin. The debit is refused in
   *  full -- no partial debit, no usage record, balance unchanged --
   *  when it would take the balance negative or breach the wallet's
   *  per-call or daily spending policy. */
  debitForUsage(
    wallet: string,
    providerCostCents: number,
    provider = 'primary',
    at: string = new Date().toISOString(),
  ): DebitResult {
    assertNonNegativeCents(providerCostCents, 'provider cost');
    if (!PROVIDERS.some((p) => p.id === provider)) {
      throw new Error(`unapproved inference provider: ${provider}`);
    }
    const marginCents = marginForCostCents(providerCostCents);
    const chargedCents = providerCostCents + marginCents;

    const policy = this.policies.get(wallet);
    if (policy?.maxPerCallCents !== undefined && chargedCents > policy.maxPerCallCents) {
      throw new Error(
        `charge of ${chargedCents} cents exceeds the per-call policy cap of ${policy.maxPerCallCents} cents`,
      );
    }
    if (policy?.maxDailyCents !== undefined) {
      const day = at.slice(0, 10);
      const dailyChargedCents = this.usageRecords
        .filter((r) => r.wallet === wallet && r.at.slice(0, 10) === day)
        .reduce((sum, r) => sum + r.chargedCents, 0);
      if (dailyChargedCents + chargedCents > policy.maxDailyCents) {
        throw new Error(
          `charge of ${chargedCents} cents would exceed the daily policy cap of ${policy.maxDailyCents} cents (already charged ${dailyChargedCents} cents today)`,
        );
      }
    }

    const balance = this.balanceOf(wallet);
    if (chargedCents > balance) {
      throw new Error(
        `insufficient prepaid balance: charge of ${chargedCents} cents exceeds balance of ${balance} cents; prepaid only, no credit is extended`,
      );
    }

    const balanceAfter = balance - chargedCents;
    this.balances.set(wallet, balanceAfter);
    this.usageRecords.push({
      wallet,
      provider,
      providerCostCents,
      chargedCents,
      marginCents,
      at,
    });
    return { chargedCents, marginCents, balanceAfter };
  }

  usageFor(wallet: string): UsageRecord[] {
    return this.usageRecords.filter((r) => r.wallet === wallet);
  }
}
