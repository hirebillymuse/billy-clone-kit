// offers/procurement.ts
// Proposal and Procurement Factory (mechanism 3,
// 'procurement_pursuit'): $149 per pursuit plus a 2% win fee.
//
// The heart of this module is the verified-facts exporter. A
// capability statement built here may contain ONLY facts backed
// by confirmed-payment ledger records (entries passing
// countsAsConfirmedPayment in ledger/agencyLedger.ts) plus
// documents the operator supplied, and operator-supplied material
// is always labelled operator-supplied -- never verified, never
// upgraded. assertExportable is the hard block: a ledger claim
// whose refs do not resolve to a real paymentTxHash in the entry
// set, or a claim carrying an unverifiable superlative, cannot
// leave through buildPursuitPackage, because the package builder
// runs the assertion internally on every claim it is handed.

import {
  countsAsConfirmedPayment,
  type ConfirmedPaymentEntry,
} from '../ledger/agencyLedger.js';
import { pctOfCents } from './types.js';

export const PROCUREMENT_OFFER_ID = 'procurement_pursuit';

/** The fixed pursuit fee: $149, in integer cents. */
export const PURSUIT_FEE_CENTS = 14_900;

/** The win fee: 2% of the contract, recognized only on a
 *  confirmed payment for the pursuit (see transitionWinFee). */
export const WIN_FEE_PCT = 2;

// ------------------------------------------------------------------
// OPERATOR-SUPPLIED DOCUMENTS. Material the operator handed over
// out of band. It may be cited in a package, but only ever under
// its own label: 'operator-supplied' is a provenance label, not a
// verification.
// ------------------------------------------------------------------
export interface OperatorDocument {
  kind: 'operator-supplied';
  label: string;
  ref: string;
}

// ------------------------------------------------------------------
// THE VERIFIED-FACTS EXPORTER.
// ------------------------------------------------------------------

/** One emitted claim. Every claim the exporter (or a package)
 *  makes is one of these: the text, what backs it, and the refs
 *  that resolve to that backing. */
export interface FactClaim {
  claim: string;
  backedBy: 'ledger' | 'operator-supplied';
  refs: string[];
}

export interface CapabilityFacts {
  /** Entries passing countsAsConfirmedPayment -- nothing else
   *  is counted, here or anywhere else in this module. */
  confirmedPaymentCount: number;
  /** Sum of grossCents over the confirmed entries only. */
  totalConfirmedGrossCents: number;
  /** Distinct venues of the confirmed entries, sorted. */
  venues: string[];
  /** Earliest and latest confirmation timestamps among the
   *  confirmed entries; null when there are none. */
  dateRange: { from: string; to: string } | null;
  /** Confirmed entries whose delivery gate passed (a confirmed
   *  entry passed by definition; kept as its own field because
   *  buyers ask for it separately). */
  deliveryGatePassCount: number;
  /** Signed-record references: the paymentTxHash of every
   *  confirmed entry, in entry order. */
  paymentTxHashes: string[];
  claims: FactClaim[];
}

export function exportVerifiedFacts(
  entries: readonly ConfirmedPaymentEntry[],
  operatorDocs: readonly OperatorDocument[] = [],
): CapabilityFacts {
  const confirmed = entries.filter((e) => countsAsConfirmedPayment(e));
  const paymentTxHashes = confirmed.map((e) => e.paymentTxHash);
  const totalConfirmedGrossCents = confirmed.reduce((sum, e) => sum + e.grossCents, 0);
  const venues = [...new Set(confirmed.map((e) => e.venue))].sort();
  const stamps = confirmed.map((e) => e.confirmedAt).sort();
  const dateRange =
    stamps.length > 0 ? { from: stamps[0], to: stamps[stamps.length - 1] } : null;
  const deliveryGatePassCount = confirmed.filter(
    (e) => e.deliveryGateResult === 'PASS',
  ).length;

  const claims: FactClaim[] = [];
  if (confirmed.length > 0) {
    claims.push({
      claim: `${confirmed.length} confirmed payments`,
      backedBy: 'ledger',
      refs: [...paymentTxHashes],
    });
    claims.push({
      claim: `Total confirmed gross: ${totalConfirmedGrossCents} cents`,
      backedBy: 'ledger',
      refs: [...paymentTxHashes],
    });
    claims.push({
      claim: `${deliveryGatePassCount} delivery-gate passes on confirmed payments`,
      backedBy: 'ledger',
      refs: [...paymentTxHashes],
    });
    if (venues.length > 0) {
      claims.push({
        claim: `Confirmed payments across venues: ${venues.join(', ')}`,
        backedBy: 'ledger',
        refs: [...paymentTxHashes],
      });
    }
    if (dateRange) {
      claims.push({
        claim: `Confirmed payment date range: ${dateRange.from} to ${dateRange.to}`,
        backedBy: 'ledger',
        refs: [...paymentTxHashes],
      });
    }
  }
  for (const doc of operatorDocs) {
    claims.push({
      claim: `Operator-supplied document: ${doc.label}`,
      backedBy: 'operator-supplied',
      refs: [doc.ref],
    });
  }

  return {
    confirmedPaymentCount: confirmed.length,
    totalConfirmedGrossCents,
    venues,
    dateRange,
    deliveryGatePassCount,
    paymentTxHashes,
    claims,
  };
}

// ------------------------------------------------------------------
// THE HARD BLOCK. A proposed claim is exportable only if its
// backing resolves. Ledger claims resolve against the entry set's
// paymentTxHashes; superlatives on the denylist are blocked
// outright, except where the spec gives them a backing route
// ('proven track record' when backed, 'award-winning' only with
// an operator-supplied document ref).
// ------------------------------------------------------------------
export interface ProposedClaim {
  text: string;
  backedBy: 'ledger' | 'operator-supplied';
  refs: string[];
}

export interface BlockedClaim {
  text: string;
  backedBy: 'ledger' | 'operator-supplied';
  refs: string[];
  reasons: string[];
}

/** Thrown by assertExportable (and therefore by
 *  buildPursuitPackage). Carries the blocked list with reasons so
 *  the caller can show exactly which claims failed and why. */
export class UnbackedClaimError extends Error {
  readonly blocked: BlockedClaim[];

  constructor(blocked: BlockedClaim[]) {
    super(
      `blocked ${blocked.length} unbacked claim(s): ` +
        blocked.map((b) => `"${b.text}" (${b.reasons.join('; ')})`).join(', '),
    );
    this.name = 'UnbackedClaimError';
    this.blocked = blocked;
  }
}

const ALWAYS_BLOCKED_PATTERNS: readonly { pattern: RegExp; label: string }[] = [
  { pattern: /industry-leading/i, label: 'industry-leading' },
  { pattern: /best-in-class/i, label: 'best-in-class' },
  { pattern: /guaranteed/i, label: 'guaranteed' },
];

function collectBlocked(
  claims: readonly ProposedClaim[],
  validTxHashes: ReadonlySet<string>,
  operatorRefs: ReadonlySet<string>,
  operatorRefsKnown: boolean,
): BlockedClaim[] {
  const blocked: BlockedClaim[] = [];
  for (const claim of claims) {
    const reasons: string[] = [];
    const resolvingLedgerRefs = claim.refs.filter((r) => validTxHashes.has(r));
    const resolvingOperatorRefs = claim.refs.filter((r) => operatorRefs.has(r));
    const hasOperatorDocRef =
      claim.backedBy === 'operator-supplied' &&
      claim.refs.length > 0 &&
      (!operatorRefsKnown || resolvingOperatorRefs.length > 0);
    const backed =
      claim.backedBy === 'ledger' ? resolvingLedgerRefs.length > 0 : hasOperatorDocRef;

    if (claim.backedBy === 'ledger' && resolvingLedgerRefs.length === 0) {
      reasons.push('ledger claim refs do not resolve to any entry paymentTxHash');
    }
    if (claim.backedBy === 'ledger' && resolvingLedgerRefs.length < claim.refs.length) {
      reasons.push('ledger claim carries a ref that is not an entry paymentTxHash');
    }
    for (const { pattern, label } of ALWAYS_BLOCKED_PATTERNS) {
      if (pattern.test(claim.text)) {
        reasons.push(`unverifiable superlative: ${label}`);
      }
    }
    if (/proven track record/i.test(claim.text) && !backed) {
      reasons.push('unverifiable superlative: proven track record (unbacked)');
    }
    if (/award-winning/i.test(claim.text) && !hasOperatorDocRef) {
      reasons.push(
        'unverifiable superlative: award-winning (requires an operator-supplied document ref)',
      );
    }
    if (reasons.length > 0) {
      blocked.push({
        text: claim.text,
        backedBy: claim.backedBy,
        refs: [...claim.refs],
        reasons,
      });
    }
  }
  return blocked;
}

/** Throws UnbackedClaimError (carrying the blocked list with
 *  reasons) if any proposed claim is unbacked or carries a
 *  blocked superlative. Returns void when every claim resolves. */
export function assertExportable(
  claims: readonly ProposedClaim[],
  entries: readonly ConfirmedPaymentEntry[] = [],
  operatorDocs: readonly OperatorDocument[] = [],
): void {
  const validTxHashes = new Set(entries.map((e) => e.paymentTxHash));
  const operatorRefs = new Set(operatorDocs.map((d) => d.ref));
  const blocked = collectBlocked(claims, validTxHashes, operatorRefs, operatorDocs.length > 0);
  if (blocked.length > 0) throw new UnbackedClaimError(blocked);
}

// ------------------------------------------------------------------
// THE PURSUIT RECORD. No package work happens before the $149
// pursuit fee is paid: createPursuit refuses a record without a
// fee payment ref.
// ------------------------------------------------------------------
export type PursuitOutcome = 'open' | 'won' | 'lost' | 'withdrawn';

export type WinFeeState =
  | 'NOT_APPLICABLE'
  | 'PENDING_OUTCOME'
  | 'AWAITING_PAYMENT'
  | 'RECOGNIZED'
  | 'VOID';

export interface Pursuit {
  id: string;
  cloneWallet: string;
  buyerRef: string;
  opportunityRef: string;
  packageVersion: number;
  pursuitFeeCents: 14_900;
  pursuitFeeTxHash: string;
  submittedAt: string | null;
  outcome: PursuitOutcome;
  contractCents: number | null;
  winFeeState: WinFeeState;
  /** 2% of the contract once the outcome is won; 0 before that
   *  and forever on a lost pursuit. A DUE figure, not revenue. */
  winFeeDueCents: number;
  /** Revenue actually recognized: stays 0 until a confirmed
   *  payment entry for this pursuit arrives (transitionWinFee). */
  winFeeRecognizedCents: number;
}

export interface CreatePursuitInput {
  id: string;
  cloneWallet: string;
  buyerRef: string;
  opportunityRef: string;
  packageVersion?: number;
  pursuitFeeTxHash: string;
  submittedAt?: string | null;
}

export function createPursuit(input: CreatePursuitInput): Pursuit {
  if (!input.pursuitFeeTxHash) {
    throw new Error('pursuit fee payment ref is required: no package work before the fee');
  }
  if (!input.id) throw new Error('pursuit id is required');
  return {
    id: input.id,
    cloneWallet: input.cloneWallet,
    buyerRef: input.buyerRef,
    opportunityRef: input.opportunityRef,
    packageVersion: input.packageVersion ?? 1,
    pursuitFeeCents: PURSUIT_FEE_CENTS,
    pursuitFeeTxHash: input.pursuitFeeTxHash,
    submittedAt: input.submittedAt ?? null,
    outcome: 'open',
    contractCents: null,
    winFeeState: 'PENDING_OUTCOME',
    winFeeDueCents: 0,
    winFeeRecognizedCents: 0,
  };
}

// ------------------------------------------------------------------
// THE WIN-FEE LEDGER STATE. Winning an outcome is not revenue:
// the 2% is RECOGNIZED only when a ConfirmedPaymentEntry arrives
// whose jobRef matches the pursuit id AND that counts as a
// confirmed payment. A lost outcome is VOID with 0 recognized,
// forever -- a later entry cannot resurrect it.
// ------------------------------------------------------------------
export type WinFeeEvent =
  | { type: 'outcome_won'; contractCents: number }
  | { type: 'outcome_lost' }
  | { type: 'payment_confirmed'; entry: ConfirmedPaymentEntry };

export function transitionWinFee(pursuit: Pursuit, event: WinFeeEvent): Pursuit {
  if (pursuit.winFeeState === 'VOID' || pursuit.outcome === 'lost') {
    return pursuit.winFeeRecognizedCents === 0
      ? { ...pursuit, winFeeState: 'VOID', winFeeRecognizedCents: 0 }
      : pursuit;
  }
  if (pursuit.winFeeState === 'RECOGNIZED') return pursuit;

  switch (event.type) {
    case 'outcome_won': {
      if (!Number.isInteger(event.contractCents) || event.contractCents <= 0) {
        throw new Error('contractCents must be a positive integer number of cents');
      }
      return {
        ...pursuit,
        outcome: 'won',
        contractCents: event.contractCents,
        winFeeState: 'AWAITING_PAYMENT',
        winFeeDueCents: pctOfCents(event.contractCents, WIN_FEE_PCT),
        winFeeRecognizedCents: 0,
      };
    }
    case 'outcome_lost':
      return {
        ...pursuit,
        outcome: 'lost',
        winFeeState: 'VOID',
        winFeeDueCents: 0,
        winFeeRecognizedCents: 0,
      };
    case 'payment_confirmed': {
      const { entry } = event;
      if (entry.jobRef !== pursuit.id) return pursuit;
      if (!countsAsConfirmedPayment(entry)) return pursuit;
      const contractCents = pursuit.contractCents ?? entry.grossCents;
      const recognized = pctOfCents(contractCents, WIN_FEE_PCT);
      return {
        ...pursuit,
        contractCents,
        winFeeState: 'RECOGNIZED',
        winFeeDueCents: recognized,
        winFeeRecognizedCents: recognized,
      };
    }
  }
}

// ------------------------------------------------------------------
// THE PACKAGE BUILDER. Assembles the buyer-specific pursuit
// package from verified facts plus buyer/template fields. Every
// capability-statement claim passes assertExportable internally
// (resolved against the facts' own ledger refs and the operator
// refs carried in the facts' claims), so an unbacked claim can
// never leave through here.
// ------------------------------------------------------------------
export interface PursuitPackageTemplate {
  capabilityStatementClaims: ProposedClaim[];
  pricingSchedule: string;
  complianceAttachmentRefs: string[];
  deliveryPlan: string;
}

export interface PursuitPackage {
  offerId: typeof PROCUREMENT_OFFER_ID;
  pursuitId: string;
  cloneWallet: string;
  buyerRef: string;
  opportunityRef: string;
  version: number;
  packageVersion: number;
  pursuitFeeCents: 14_900;
  pursuitFeeTxHash: string;
  winFeePct: typeof WIN_FEE_PCT;
  facts: CapabilityFacts;
  capabilityStatementClaims: ProposedClaim[];
  pricingSchedule: string;
  complianceAttachmentRefs: string[];
  deliveryPlan: string;
  submittedAt: string | null;
}

export function buildPursuitPackage(
  pursuit: Pursuit,
  facts: CapabilityFacts,
  template: PursuitPackageTemplate,
): PursuitPackage {
  if (!pursuit.pursuitFeeTxHash) {
    throw new Error('pursuit fee payment ref is required: no package work before the fee');
  }
  const validTxHashes = new Set(facts.paymentTxHashes);
  const operatorRefs = new Set(
    facts.claims.filter((c) => c.backedBy === 'operator-supplied').flatMap((c) => c.refs),
  );
  const blocked = collectBlocked(
    template.capabilityStatementClaims,
    validTxHashes,
    operatorRefs,
    operatorRefs.size > 0,
  );
  if (blocked.length > 0) throw new UnbackedClaimError(blocked);

  return {
    offerId: PROCUREMENT_OFFER_ID,
    pursuitId: pursuit.id,
    cloneWallet: pursuit.cloneWallet,
    buyerRef: pursuit.buyerRef,
    opportunityRef: pursuit.opportunityRef,
    version: pursuit.packageVersion,
    packageVersion: pursuit.packageVersion,
    pursuitFeeCents: PURSUIT_FEE_CENTS,
    pursuitFeeTxHash: pursuit.pursuitFeeTxHash,
    winFeePct: WIN_FEE_PCT,
    facts,
    capabilityStatementClaims: template.capabilityStatementClaims.map((c) => ({
      ...c,
      refs: [...c.refs],
    })),
    pricingSchedule: template.pricingSchedule,
    complianceAttachmentRefs: [...template.complianceAttachmentRefs],
    deliveryPlan: template.deliveryPlan,
    submittedAt: pursuit.submittedAt,
  };
}
