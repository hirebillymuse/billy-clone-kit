// tests/agency-ledger.test.ts
// The agency percentage table (Micro 5 / Core 8 / Standard 10 /
// Managed 12), refund netting in the same entry, and the signed
// confirmed-payment report a clone sends into Billy's agency ledger.

import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  computeAgencySplit,
  countsAsConfirmedPayment,
  tierForGross,
  type ConfirmedPaymentEntry,
} from '../src/ledger/agencyLedger.js';
import { AgencyReportClient } from '../src/ledger/reportClient.js';

describe('agency percentage table', () => {
  it('tiers break at the binding boundaries', () => {
    expect(tierForGross(999).name).toBe('Micro'); // $9.99
    expect(tierForGross(1_000).name).toBe('Core'); // $10.00
    expect(tierForGross(9_999).name).toBe('Core'); // $99.99
    expect(tierForGross(10_000).name).toBe('Standard'); // $100.00
    expect(tierForGross(49_999).name).toBe('Standard'); // $499.99
    expect(tierForGross(50_000).name).toBe('Managed'); // $500.00
    expect(tierForGross(999).pct).toBe(5);
    expect(tierForGross(1_000).pct).toBe(8);
    expect(tierForGross(10_000).pct).toBe(10);
    expect(tierForGross(50_000).pct).toBe(12);
  });

  it('split math: Core $50 job takes 8%', () => {
    const split = computeAgencySplit(5_000);
    expect(split.tier).toBe('Core');
    expect(split.agencyTakeCents).toBe(400);
    expect(split.agentNetCents).toBe(4_600);
  });

  it('refunds net against the same entry: the percentage is taken on gross minus refunded', () => {
    const split = computeAgencySplit(5_000, 1_000);
    expect(split.netBaseCents).toBe(4_000);
    expect(split.agencyTakeCents).toBe(320);
    expect(split.agentNetCents).toBe(3_680);
  });

  it('a fully refunded job yields a zero take and does not count as a confirmed payment', () => {
    const split = computeAgencySplit(5_000, 5_000);
    expect(split.agencyTakeCents).toBe(0);
    const entry: ConfirmedPaymentEntry = {
      jobRef: 'job-1',
      venue: 'test-venue',
      payer: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      grossCents: 5_000,
      refundedCents: 5_000,
      deliveryGateResult: 'PASS',
      paymentTxHash: '0xtx',
      confirmedAt: new Date().toISOString(),
    };
    expect(countsAsConfirmedPayment(entry)).toBe(false);
    expect(countsAsConfirmedPayment({ ...entry, refundedCents: 0 })).toBe(true);
    expect(countsAsConfirmedPayment({ ...entry, refundedCents: 0, deliveryGateResult: 'FAIL' })).toBe(false);
  });
});

describe('agency report client', () => {
  const entry: ConfirmedPaymentEntry = {
    jobRef: 'job-42',
    venue: 'test-venue',
    payer: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    grossCents: 5_000,
    refundedCents: 0,
    deliveryGateResult: 'PASS',
    paymentTxHash: '0xsettled',
    confirmedAt: new Date().toISOString(),
  };

  it('builds and signs a report, queues it in the outbox', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'clone-ledger-'));
    const outboxPath = join(dir, 'outbox.jsonl');
    const client = new AgencyReportClient({
      cloneId: 'test-clone',
      cloneWallet: '0x1111111111111111111111111111111111111111',
      outboxPath,
      signer: async (m) => `0xsig:${m.length}`,
    });
    const report = await client.buildReport(entry);
    expect(report).not.toBeNull();
    expect(report?.split.agencyTakeCents).toBe(400);
    expect(report?.signature).toBeTruthy();

    const submitted = await client.submitReport(report!);
    expect(submitted.queued).toBe(true);
    expect(submitted.delivered).toBe(false); // no endpoint configured
    const lines = readFileSync(outboxPath, 'utf8').trim().split('\n');
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]).entry.jobRef).toBe('job-42');
  });

  it('refuses to build a report for an entry that does not count', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'clone-ledger-'));
    const client = new AgencyReportClient({
      cloneId: 'test-clone',
      cloneWallet: '0x1111111111111111111111111111111111111111',
      outboxPath: join(dir, 'outbox.jsonl'),
    });
    expect(await client.buildReport({ ...entry, refundedCents: 5_000 })).toBeNull();
    expect(await client.buildReport({ ...entry, deliveryGateResult: 'FAIL' })).toBeNull();
  });
});
