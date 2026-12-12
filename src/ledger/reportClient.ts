// ledger/reportClient.ts
// The clone -> Billy reporting client. After a job settles, the clone
// builds a confirmed-payment report: the ledger entry, the agency
// split computed from the binding table, and the clone's wallet
// signature over the whole payload. The report is appended to the
// clone's local outbox (JSON lines) and, when a ledger endpoint is
// configured, POSTed to Billy's agency ledger.
//
// Honesty rules baked in:
//   - a report is built ONLY from an entry that counts as a confirmed
//     payment (positive net, delivery gate PASS) -- buildReport returns
//     null for anything else, so an unpaid or failed job can never be
//     reported as revenue;
//   - the split comes from computeAgencySplit, never from caller math;
//   - internal house work is flagged as internal, never disguised as
//     external demand.

import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { SignMessage } from '../chain/ports.js';
import {
  BILLY_FRANCHISE_WALLET,
  CLONE_FRANCHISE_CUT_PCT,
  GRANDCLONE_OVERRIDE_PCT,
} from '../activation/constants.js';
import {
  computeAgencySplit,
  computeFranchiseRouting,
  countsAsConfirmedPayment,
  DIRECT_CLONE_LINEAGE,
  type ConfirmedPaymentEntry,
  type FranchiseLineage,
} from './agencyLedger.js';

export interface ConfirmedPaymentReport {
  kind: 'billy-agency-confirmed-payment';
  cloneId: string;
  cloneWallet: string;
  entry: ConfirmedPaymentEntry;
  split: ReturnType<typeof computeAgencySplit>;
  /** The 10%-for-life clone franchise cut on this payment, routed
   *  at settlement (ledger/settlement.ts). Separate from and in
   *  addition to the routed-work split above. The full destination
   *  split of the cut is in the routing fields below. */
  franchiseCut: { pct: number; amountCents: number; to: string };
  /** This clone's franchise generation: 1 = direct clone of Billy,
   *  2 = grand-clone, deeper as counted. Signed, so a clone cannot
   *  quietly re-report itself as a shallower generation later. */
  generation: number;
  /** The generational override on this payment: GRANDCLONE_OVERRIDE_PCT
   *  (3%) of gross routed to Billy's wallet when generation >= 2,
   *  zero at generation 1. Paid out of the franchise cut, never in
   *  addition to it. */
  generationalOverride: { pct: number; amountCents: number; to: string };
  /** The parent clone's share of the cut (generations 2 and 3 with
   *  a parent on record): the cut minus the override, routed to the
   *  parent clone's wallet. Null whenever no parent share routed. */
  parentShare: { amountCents: number; to: string } | null;
  /** True when the buyer was the agency/clone itself (house work).
   *  Counts for the earning agent's credential; never as external demand. */
  internal: boolean;
  reportedAt: string;
  signature: string | null;
}

export function canonicalReportPayload(r: Omit<ConfirmedPaymentReport, 'signature'>): string {
  // Fixed field order: the signature covers exactly this string.
  return JSON.stringify({
    kind: r.kind,
    cloneId: r.cloneId,
    cloneWallet: r.cloneWallet,
    entry: r.entry,
    split: r.split,
    franchiseCut: r.franchiseCut,
    generation: r.generation,
    generationalOverride: r.generationalOverride,
    parentShare: r.parentShare,
    internal: r.internal,
    reportedAt: r.reportedAt,
  });
}

export class AgencyReportClient {
  constructor(
    private readonly opts: {
      cloneId: string;
      cloneWallet: string;
      outboxPath: string;
      ledgerEndpoint?: string;
      signer?: SignMessage;
      fetchFn?: typeof fetch;
      /** This clone's franchise lineage, recorded at its own
       *  registration. Defaults to a direct clone of Billy. */
      lineage?: FranchiseLineage;
    },
  ) {}

  /** Build (and sign) a report for one settled job. Returns null when
   *  the entry does not count as a confirmed payment. */
  async buildReport(
    entry: ConfirmedPaymentEntry,
    opts: { internal?: boolean } = {},
  ): Promise<ConfirmedPaymentReport | null> {
    if (!countsAsConfirmedPayment(entry)) return null;
    const routing = computeFranchiseRouting(entry.grossCents, this.opts.lineage ?? DIRECT_CLONE_LINEAGE);
    const unsigned: Omit<ConfirmedPaymentReport, 'signature'> = {
      kind: 'billy-agency-confirmed-payment',
      cloneId: this.opts.cloneId,
      cloneWallet: this.opts.cloneWallet,
      entry,
      split: computeAgencySplit(entry.grossCents, entry.refundedCents),
      franchiseCut: {
        pct: CLONE_FRANCHISE_CUT_PCT,
        amountCents: routing.totalCutCents,
        to: BILLY_FRANCHISE_WALLET,
      },
      generation: routing.generation,
      generationalOverride: {
        pct: routing.generation >= 2 ? GRANDCLONE_OVERRIDE_PCT : 0,
        amountCents: routing.overrideCents,
        to: BILLY_FRANCHISE_WALLET,
      },
      parentShare:
        routing.parentShareCents > 0 && routing.parentWallet
          ? { amountCents: routing.parentShareCents, to: routing.parentWallet }
          : null,
      internal: opts.internal ?? false,
      reportedAt: new Date().toISOString(),
    };
    const signature = this.opts.signer
      ? await this.opts.signer(canonicalReportPayload(unsigned))
      : null;
    return { ...unsigned, signature };
  }

  /** Append the report to the local outbox and, if an endpoint is
   *  configured, POST it to Billy's agency ledger. The outbox append
   *  happens first and is the durable record; a failed POST leaves the
   *  report queued in the outbox for retry, never lost, never resent
   *  as a duplicate claim of new revenue. */
  async submitReport(report: ConfirmedPaymentReport): Promise<{ queued: true; delivered: boolean }> {
    mkdirSync(dirname(this.opts.outboxPath), { recursive: true });
    appendFileSync(this.opts.outboxPath, JSON.stringify(report) + '\n');
    if (!this.opts.ledgerEndpoint) {
      return { queued: true, delivered: false };
    }
    try {
      const fetchFn = this.opts.fetchFn ?? fetch;
      const res = await fetchFn(this.opts.ledgerEndpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(report),
      });
      return { queued: true, delivered: res.ok };
    } catch {
      return { queued: true, delivered: false };
    }
  }
}
