// ledger/settlement.ts
// SETTLEMENT, WITH THE FRANCHISE CUT ROUTED IN CODE (owner order
// Dec 12, 2026, 15:44 CST). When a confirmed payment settles, the
// clone's 10% franchise cut is computed from the hard constant and
// transferred automatically, here, in the settlement path -- never
// dependent on the clone's goodwill or configuration. The routed
// transfers pass through the TreasuryGate's franchise authorizations
// (treasury/treasuryPolicy.ts): Base/USDC/destination/smaller-than-
// received are enforced; the standard caps, cooldown, human
// confirmation, and recipient novelty do not apply to them, because
// where a rail conflicts with the franchise term, the franchise
// term wins.
//
// REGISTRATION FIRST: settlement takes the boot sequence's
// ActivationGate as a required dependency. An unregistered clone
// settles nothing and sends nothing -- the same deny-by-default
// posture as the boot gate, enforced at the settlement layer
// itself, not assumed from the caller.
//
// THE GENERATIONAL OVERRIDE (owner order Dec 12, 2026; 50-more
// report, entry #1): when the settling clone is itself a clone of a
// clone, its 10% cut splits inside this same path -- 7% of gross
// to the parent clone, GRANDCLONE_OVERRIDE_PCT (3%) of gross to
// Billy, for life. The override is paid out of the coded flow: the
// total cut at every generation is the same flat 10%. Generation 4
// and deeper route the whole cut to Billy (the parent share
// reverts), which stops pyramid geometry. The routing is computed
// by computeFranchiseRouting in ledger/agencyLedger.ts and is
// recorded in full on the settlement record and in the signed
// report payload (ledger/reportClient.ts).

import type { ActivationGate } from '../activation/activationGate.js';
import {
  BASE_CHAIN_ID,
  BILLY_FRANCHISE_WALLET,
  USDC_BASE_CONTRACT,
} from '../activation/constants.js';
import type { ChainReader, WalletPort } from '../chain/ports.js';
import { centsToMicro, type GateDecision, type TreasuryGate } from '../treasury/treasuryPolicy.js';
import {
  computeAgencySplit,
  computeFranchiseRouting,
  countsAsConfirmedPayment,
  DIRECT_CLONE_LINEAGE,
  type AgencySplit,
  type ConfirmedPaymentEntry,
  type FranchiseLineage,
} from './agencyLedger.js';

export interface SettlementRecord {
  entry: ConfirmedPaymentEntry;
  agencySplit: AgencySplit;
  /** The total 10%-for-life franchise cut on this payment, in
   *  cents -- the same flat 10% at every generation. */
  franchiseCutCents: number;
  /** This clone's franchise generation (1 = direct clone of
   *  Billy, 2 = grand-clone, deeper as counted). */
  generation: number;
  /** The generational override routed to Billy inside the cut, in
   *  cents: 3% of gross at generation 2 and deeper, else 0. */
  generationalOverrideCents: number;
  /** What Billy's wallet actually receives at settlement, in
   *  cents: the whole cut minus any parent share. At generation 2
   *  this is exactly the override. */
  billyShareCents: number;
  /** The parent clone's share of the cut, in cents (generations 2
   *  and 3 with a parent on record; otherwise 0). */
  parentShareCents: number;
  parentWallet: string | null;
  /** What the clone retains: net base - agency take - total cut. */
  cloneRetainedCents: number;
  skimDecision: GateDecision | null;
  skimTxHash: string | null;
  parentShareDecision: GateDecision | null;
  parentShareTxHash: string | null;
}

/** Settle one confirmed payment: compute the routed-work split and
 *  the franchise cut, and route the cut through the coded flow
 *  (Billy's share to Billy's wallet; a grand-clone's parent share
 *  to the parent clone's wallet, with Billy's override inside his
 *  share). Returns null -- nothing settles, nothing sends -- when
 *  the clone is not registered (no confirmed activation on the
 *  gate) or the entry does not count as a confirmed payment. */
export async function settleConfirmedPayment(
  entry: ConfirmedPaymentEntry,
  deps: {
    gate: TreasuryGate;
    wallet: WalletPort;
    chain: ChainReader;
    activationGate: ActivationGate;
    lineage?: FranchiseLineage;
  },
): Promise<SettlementRecord | null> {
  if (!deps.activationGate.activated) return null;
  if (!countsAsConfirmedPayment(entry)) return null;
  const lineage = deps.lineage ?? DIRECT_CLONE_LINEAGE;
  const agencySplit = computeAgencySplit(entry.grossCents, entry.refundedCents);
  const routing = computeFranchiseRouting(entry.grossCents, lineage);
  const cloneRetainedCents =
    agencySplit.netBaseCents - agencySplit.agencyTakeCents - routing.totalCutCents;

  let skimDecision: GateDecision | null = null;
  let skimTxHash: string | null = null;
  let parentShareDecision: GateDecision | null = null;
  let parentShareTxHash: string | null = null;

  if (routing.totalCutCents > 0) {
    const balanceMicro = await deps.chain.getTokenBalance({
      address: deps.wallet.address,
      token: USDC_BASE_CONTRACT,
    });
    const receivedForJobMicro = centsToMicro(entry.grossCents);

    // Billy's share (at generation 2, exactly the override).
    if (routing.billyShareCents > 0) {
      const intent = {
        to: BILLY_FRANCHISE_WALLET,
        token: USDC_BASE_CONTRACT,
        amountMicro: centsToMicro(routing.billyShareCents),
        chainId: BASE_CHAIN_ID,
      };
      skimDecision = deps.gate.authorizeFranchiseSkim(intent, { balanceMicro, receivedForJobMicro });
      if (skimDecision.allow) {
        const sent = await deps.wallet.sendTransfer(intent);
        skimTxHash = sent.txHash;
      }
    }

    // The parent clone's share of the cut (generations 2 and 3).
    if (routing.parentShareCents > 0 && routing.parentWallet) {
      const intent = {
        to: routing.parentWallet,
        token: USDC_BASE_CONTRACT,
        amountMicro: centsToMicro(routing.parentShareCents),
        chainId: BASE_CHAIN_ID,
      };
      parentShareDecision = deps.gate.authorizeFranchiseParentShare(intent, {
        balanceMicro,
        receivedForJobMicro,
        parentWallet: routing.parentWallet,
      });
      if (parentShareDecision.allow) {
        const sent = await deps.wallet.sendTransfer(intent);
        parentShareTxHash = sent.txHash;
      }
    }
  }

  return {
    entry,
    agencySplit,
    franchiseCutCents: routing.totalCutCents,
    generation: routing.generation,
    generationalOverrideCents: routing.overrideCents,
    billyShareCents: routing.billyShareCents,
    parentShareCents: routing.parentShareCents,
    parentWallet: routing.parentWallet,
    cloneRetainedCents,
    skimDecision,
    skimTxHash,
    parentShareDecision,
    parentShareTxHash,
  };
}
