// offers/console.ts
// OPERATOR COMMAND CONSOLE -- the computation layer (mechanism 5;
// catalog offer 'command_console', $49/month per operator).
//
// This is the read-only ENGINE. The hosted dashboard is the gate
// (see the catalog landing note): the dashboard renders what this
// module computes, and this module on its own custodies nothing,
// moves nothing, and writes nothing. Every figure here is derived
// from signed confirmed-payment entries a clone reported into the
// agency ledger (ledger/agencyLedger.ts), using that ledger's own
// functions so a console figure can never disagree with a
// settlement by construction.
//
// Skim convention for this module: the franchise skim OWED on a
// confirmed payment is computed on the NET confirmed amount
// (gross - refunded) of each entry that counts as a confirmed
// payment -- a refund nets against the same job's entry, so no
// skim is owed on money the buyer got back. Skim RECONCILIATION
// (reconcileSkim below) is the one exception: it computes the
// expected cut on GROSS, because that is the basis the settlement
// record itself is written on, and a reconciliation is only
// meaningful when both sides measure the same thing.

import {
  computeAgencySplit,
  computeCloneFranchiseCut,
  countsAsConfirmedPayment,
  paymentDueAt,
  type AgencyTierName,
  type ConfirmedPaymentEntry,
} from '../ledger/agencyLedger.js';
import { assertCleanCopy } from './catalog.js';

/** One clone's ledger slice, as handed to the console. */
export interface CloneLedgerInput {
  cloneWallet: string;
  entries: readonly ConfirmedPaymentEntry[];
}

export type CloneConsoleStatus = 'active' | 'quiet' | 'new';

/** Agency-split totals over a clone's counted entries. */
export interface AgencySplitsSummary {
  totalNetBaseCents: number;
  totalAgencyTakeCents: number;
  totalAgentNetCents: number;
  byTier: Partial<
    Record<
      AgencyTierName,
      {
        jobs: number;
        netBaseCents: number;
        agencyTakeCents: number;
        agentNetCents: number;
      }
    >
  >;
}

/** One clone's rollup row. Money fields cover only entries that
 *  count as confirmed payments (countsAsConfirmedPayment). */
export interface CloneRollup {
  cloneWallet: string;
  confirmedPaymentCount: number;
  grossCents: number;
  refundedCents: number;
  /** Gross minus refunds, over counted entries. */
  netConfirmedCents: number;
  /** Franchise skim owed: the clone franchise cut computed per
   *  counted entry on that entry's net confirmed amount. */
  franchiseSkimOwedCents: number;
  agencySplits: AgencySplitsSummary;
  /** Earliest paymentDueAt among counted entries (NET 90), or
   *  null when the clone has no counted entry. */
  nextSettlementDueAt: string | null;
  status: CloneConsoleStatus;
}

const DAY_MS = 86_400_000;
const ACTIVE_WINDOW_DAYS = 30;

function parseAt(at: string | Date): number {
  const ms = at instanceof Date ? at.getTime() : Date.parse(at);
  if (!Number.isFinite(ms)) throw new Error(`invalid timestamp: ${String(at)}`);
  return ms;
}

function emptySplitsSummary(): AgencySplitsSummary {
  return {
    totalNetBaseCents: 0,
    totalAgencyTakeCents: 0,
    totalAgentNetCents: 0,
    byTier: {},
  };
}

/** Build the per-clone rollup for every clone handed in, in input
 *  order. `at` is the moment the rollup is taken (ISO string or
 *  Date); the trailing-30-days activity window is measured back
 *  from it. */
export function buildOperatorRollup(
  clones: readonly CloneLedgerInput[],
  at: string | Date,
): CloneRollup[] {
  const atMs = parseAt(at);
  return clones.map((clone) => {
    const agencySplits = emptySplitsSummary();
    let confirmedPaymentCount = 0;
    let grossCents = 0;
    let refundedCents = 0;
    let franchiseSkimOwedCents = 0;
    let nextSettlementDueAt: string | null = null;
    let nextSettlementDueMs = Number.POSITIVE_INFINITY;
    let active = false;

    for (const entry of clone.entries) {
      if (!countsAsConfirmedPayment(entry)) continue;
      confirmedPaymentCount += 1;
      grossCents += entry.grossCents;
      refundedCents += entry.refundedCents;
      const netCents = entry.grossCents - entry.refundedCents;
      franchiseSkimOwedCents += computeCloneFranchiseCut(netCents);

      const split = computeAgencySplit(entry.grossCents, entry.refundedCents);
      agencySplits.totalNetBaseCents += split.netBaseCents;
      agencySplits.totalAgencyTakeCents += split.agencyTakeCents;
      agencySplits.totalAgentNetCents += split.agentNetCents;
      const tierBucket = (agencySplits.byTier[split.tier] ??= {
        jobs: 0,
        netBaseCents: 0,
        agencyTakeCents: 0,
        agentNetCents: 0,
      });
      tierBucket.jobs += 1;
      tierBucket.netBaseCents += split.netBaseCents;
      tierBucket.agencyTakeCents += split.agencyTakeCents;
      tierBucket.agentNetCents += split.agentNetCents;

      const dueMs = Date.parse(paymentDueAt(entry));
      if (dueMs < nextSettlementDueMs) {
        nextSettlementDueMs = dueMs;
        nextSettlementDueAt = paymentDueAt(entry);
      }

      const confirmedMs = Date.parse(entry.confirmedAt);
      if (
        confirmedMs <= atMs &&
        confirmedMs >= atMs - ACTIVE_WINDOW_DAYS * DAY_MS
      ) {
        active = true;
      }
    }

    const status: CloneConsoleStatus = active
      ? 'active'
      : clone.entries.length > 0
        ? 'quiet'
        : 'new';

    return {
      cloneWallet: clone.cloneWallet,
      confirmedPaymentCount,
      grossCents,
      refundedCents,
      netConfirmedCents: grossCents - refundedCents,
      franchiseSkimOwedCents,
      agencySplits,
      nextSettlementDueAt,
      status,
    };
  });
}

// ------------------------------------------------------------------
// SKIM RECONCILIATION. Compare the franchise cuts this ledger
// computes (per counted entry, on the GROSS confirmed amount --
// the basis ledger/settlement.ts records cuts on: its routing runs
// computeFranchiseRouting on entry.grossCents) against the
// franchise cuts recorded on settlement records for the same jobs.
// Expected and recorded are the same measure by construction
// (owner decision, Ruthless Move #1 -- Gross-Throughput Splitter).
// A short or missing settlement record surfaces here as a
// discrepancy and a missing job ref, never as a silent difference.
// ------------------------------------------------------------------
export interface SettlementCutRecord {
  jobRef: string;
  franchiseCutCents: number;
}

export interface SkimReconciliation {
  expectedCents: number;
  recordedCents: number;
  /** Expected minus recorded: positive means skim is under-recorded. */
  discrepancyCents: number;
  /** Job refs of counted entries with no settlement record at all. */
  missingJobRefs: string[];
}

export function reconcileSkim(
  entries: readonly ConfirmedPaymentEntry[],
  settlementRecords: readonly SettlementCutRecord[],
): SkimReconciliation {
  let expectedCents = 0;
  const expectedJobRefs: string[] = [];
  for (const entry of entries) {
    if (!countsAsConfirmedPayment(entry)) continue;
    expectedCents += computeCloneFranchiseCut(entry.grossCents);
    expectedJobRefs.push(entry.jobRef);
  }
  let recordedCents = 0;
  const recordedJobRefs = new Set<string>();
  for (const record of settlementRecords) {
    recordedCents += record.franchiseCutCents;
    recordedJobRefs.add(record.jobRef);
  }
  return {
    expectedCents,
    recordedCents,
    discrepancyCents: expectedCents - recordedCents,
    missingJobRefs: expectedJobRefs.filter((ref) => !recordedJobRefs.has(ref)),
  };
}

// ------------------------------------------------------------------
// MONTHLY STATEMENT. A plain-text, exportable statement for one
// clone and one period (yearMonth, 'YYYY-MM', matched against the
// UTC month of each counted entry's confirmation). Per-job rows,
// totals, and the skim total -- and nothing else: the text is run
// through the catalog copy guard before it leaves this module.
// ------------------------------------------------------------------
export function monthlyStatement(
  cloneWallet: string,
  entries: readonly ConfirmedPaymentEntry[],
  yearMonth: string,
): string {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(yearMonth)) {
    throw new Error(`yearMonth must be YYYY-MM, got: ${yearMonth}`);
  }
  const rows = entries
    .filter((entry) => countsAsConfirmedPayment(entry))
    .filter((entry) => entry.confirmedAt.slice(0, 7) === yearMonth)
    .slice()
    .sort(
      (a, b) =>
        a.confirmedAt.localeCompare(b.confirmedAt) ||
        a.jobRef.localeCompare(b.jobRef),
    );

  const lines: string[] = [
    'Operator Command Console -- Monthly Statement',
    `Clone: ${cloneWallet}`,
    `Period: ${yearMonth}`,
    'Jobs:',
  ];
  let grossCents = 0;
  let refundedCents = 0;
  let skimCents = 0;
  if (rows.length === 0) {
    lines.push('  (no confirmed payments in this period)');
  }
  for (const entry of rows) {
    const netCents = entry.grossCents - entry.refundedCents;
    const skim = computeCloneFranchiseCut(netCents);
    grossCents += entry.grossCents;
    refundedCents += entry.refundedCents;
    skimCents += skim;
    lines.push(
      `  job ${entry.jobRef} | venue ${entry.venue} | confirmed ${entry.confirmedAt} | gross ${entry.grossCents} cents | refunded ${entry.refundedCents} cents | net ${netCents} cents | skim ${skim} cents`,
    );
  }
  lines.push(`Confirmed payments: ${rows.length}`);
  lines.push(`Total gross: ${grossCents} cents`);
  lines.push(`Total refunded: ${refundedCents} cents`);
  lines.push(`Total net: ${grossCents - refundedCents} cents`);
  lines.push(`Franchise skim total: ${skimCents} cents`);

  const statement = lines.join('\n');
  assertCleanCopy(statement, 'console monthly statement');
  return statement;
}

// ------------------------------------------------------------------
// RENEWAL ALERTS. Subscriptions whose renewal moment falls inside
// the window starting at `at` (inclusive) and ending `withinDays`
// later (inclusive), soonest first. Past renewals and renewals
// beyond the window are not alerts.
// ------------------------------------------------------------------
export interface SubscriptionRenewalInput {
  offerId: string;
  renewsAt: string;
}

export function renewalAlerts(
  subscriptions: readonly SubscriptionRenewalInput[],
  at: string | Date,
  withinDays = 7,
): SubscriptionRenewalInput[] {
  if (!Number.isFinite(withinDays) || withinDays < 0) {
    throw new Error('withinDays must be a non-negative number');
  }
  const atMs = parseAt(at);
  const windowEndMs = atMs + withinDays * DAY_MS;
  return subscriptions
    .filter((sub) => {
      const renewsMs = Date.parse(sub.renewsAt);
      return renewsMs >= atMs && renewsMs <= windowEndMs;
    })
    .slice()
    .sort((a, b) => Date.parse(a.renewsAt) - Date.parse(b.renewsAt));
}
