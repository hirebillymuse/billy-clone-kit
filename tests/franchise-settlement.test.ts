// tests/franchise-settlement.test.ts
// Smoke coverage for the coded clone terms (owner orders Dec 12,
// 2026): terms acknowledgment round-trip, the 10%-for-life
// franchise cut computed and ROUTED at settlement with mocked
// chain/wallet, and the received-first outbound money rule. All
// chain access is mocked; nothing here touches a real chain.

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ActivationGate } from '../src/activation/activationGate.js';
import type { ActivationReceipt } from '../src/activation/receipt.js';
import {
  BILLY_FRANCHISE_WALLET,
  CLONE_FRANCHISE_CUT_PCT,
  GRANDCLONE_OVERRIDE_PCT,
  USDC_BASE_CONTRACT,
} from '../src/activation/constants.js';
import {
  franchiseTermsHash,
  readTermsAcknowledgment,
  requireTermsAcknowledgment,
  writeTermsAcknowledgment,
} from '../src/activation/terms.js';
import type { ChainReader, TransferRequest, WalletPort } from '../src/chain/ports.js';
import {
  computeCloneFranchiseCut,
  computeFranchiseRouting,
  type ConfirmedPaymentEntry,
} from '../src/ledger/agencyLedger.js';
import { AgencyReportClient, canonicalReportPayload } from '../src/ledger/reportClient.js';
import { settleConfirmedPayment } from '../src/ledger/settlement.js';
import {
  BILLY_TREASURY_POLICY,
  evaluateOutboundMoneyRule,
  SpendLedger,
  TreasuryGate,
} from '../src/treasury/treasuryPolicy.js';

const CLONE = '0x1111111111111111111111111111111111111111';
const PARENT = '0x3333333333333333333333333333333333333333';

/** An ActivationGate with a (stub) confirmed registration receipt:
 *  the registered-clone side of the settlement gate. */
function activatedGate(treasury: TreasuryGate): ActivationGate {
  const receipt: ActivationReceipt = {
    kind: 'billy-clone-franchise-activation',
    cloneWallet: CLONE,
    billyWallet: BILLY_FRANCHISE_WALLET,
    txHash: '0xactivation',
    amountMicro: '5000000',
    blockNumber: '100',
    confirmedAt: '2026-12-12T00:00:00.000Z',
    signature: null,
  };
  return new ActivationGate(treasury, receipt);
}

describe('franchise terms acknowledgment', () => {
  it('round-trips through local state and binds to the terms hash', () => {
    const dir = mkdtempSync(join(tmpdir(), 'clone-kit-terms-'));
    expect(readTermsAcknowledgment(dir)).toBeNull();
    const ack = writeTermsAcknowledgment(dir, CLONE);
    expect(ack.termsHash).toBe(franchiseTermsHash());
    expect(requireTermsAcknowledgment(readTermsAcknowledgment(dir), CLONE)).toBeTruthy();
    expect(() => requireTermsAcknowledgment(readTermsAcknowledgment(dir), BILLY_FRANCHISE_WALLET)).toThrow();
    expect(() => requireTermsAcknowledgment(null, CLONE)).toThrow();
  });
});

describe('the 10% franchise cut', () => {
  it('is a hard 10% of gross, for everything', () => {
    expect(CLONE_FRANCHISE_CUT_PCT).toBe(10);
    expect(computeCloneFranchiseCut(25_000)).toBe(2_500); // $250 -> $25
    expect(computeCloneFranchiseCut(700)).toBe(70); // $7 -> $0.70
    expect(computeCloneFranchiseCut(0)).toBe(0);
  });

  it('a mocked inbound confirmed payment shows the skim computed and routed in the settlement record', async () => {
    const sent: TransferRequest[] = [];
    const wallet: WalletPort = {
      address: CLONE,
      signMessage: async () => '0xmocksignature',
      async sendTransfer(req) {
        sent.push(req);
        return { txHash: '0xskimtx' };
      },
    };
    const chain: ChainReader = {
      async findTransfer() {
        return null;
      },
      async getBlockNumber() {
        return 200n;
      },
      async getTokenBalance() {
        return 25_000_000n; // $25.00 on hand
      },
    };
    const gate = new TreasuryGate(BILLY_TREASURY_POLICY, new SpendLedger());
    const entry: ConfirmedPaymentEntry = {
      jobRef: 'job-smoke-1',
      venue: 'mock-venue',
      payer: '0x2222222222222222222222222222222222222222',
      grossCents: 25_000, // $250 confirmed
      refundedCents: 0,
      deliveryGateResult: 'PASS',
      paymentTxHash: '0xinbound',
      confirmedAt: '2026-12-12T00:00:00.000Z',
    };
    const record = await settleConfirmedPayment(entry, { gate, wallet, chain, activationGate: activatedGate(gate) });
    expect(record).not.toBeNull();
    expect(record?.franchiseCutCents).toBe(2_500); // 10% of $250
    expect(record?.skimDecision?.allow).toBe(true);
    expect(record?.skimTxHash).toBe('0xskimtx');
    expect(sent).toHaveLength(1);
    expect(sent[0].to.toLowerCase()).toBe(BILLY_FRANCHISE_WALLET.toLowerCase());
    expect(sent[0].token.toLowerCase()).toBe(USDC_BASE_CONTRACT.toLowerCase());
    expect(sent[0].amountMicro).toBe(25_000_000n); // $25.00 in USDC micro-units
    // $250 gross is the Standard tier: routed-work take 10% ($25);
    // retained = 250 - 25 (agency) - 25 (franchise cut) = $200.
    expect(record?.cloneRetainedCents).toBe(20_000);
  });

  it('an unconfirmed payment settles nothing and skims nothing', async () => {
    const sent: TransferRequest[] = [];
    const wallet: WalletPort = {
      address: CLONE,
      signMessage: async () => '0xmocksignature',
      async sendTransfer(req) {
        sent.push(req);
        return { txHash: '0xnever' };
      },
    };
    const chain: ChainReader = {
      async findTransfer() {
        return null;
      },
      async getBlockNumber() {
        return 200n;
      },
      async getTokenBalance() {
        return 0n;
      },
    };
    const gate = new TreasuryGate(BILLY_TREASURY_POLICY, new SpendLedger());
    const entry: ConfirmedPaymentEntry = {
      jobRef: 'job-smoke-2',
      venue: 'mock-venue',
      payer: '0x2222222222222222222222222222222222222222',
      grossCents: 25_000,
      refundedCents: 0,
      deliveryGateResult: 'FAIL',
      paymentTxHash: '0xunconfirmed',
      confirmedAt: '2026-12-12T00:00:00.000Z',
    };
    expect(await settleConfirmedPayment(entry, { gate, wallet, chain, activationGate: activatedGate(gate) })).toBeNull();
    expect(sent).toHaveLength(0);
  });
});

describe('outbound money rule (received-first, received-more)', () => {
  it('refuses non-work purposes and payouts not covered by receipts', () => {
    expect(evaluateOutboundMoneyRule({ purpose: 'other', receivedForJobMicro: 10n, amountMicro: 1n }).ok).toBe(false);
    expect(evaluateOutboundMoneyRule({ purpose: 'work_payment', receivedForJobMicro: 0n, amountMicro: 1n }).ok).toBe(false);
    expect(evaluateOutboundMoneyRule({ purpose: 'work_payment', receivedForJobMicro: 100n, amountMicro: 100n }).ok).toBe(false);
    expect(evaluateOutboundMoneyRule({ purpose: 'work_payment', receivedForJobMicro: 101n, amountMicro: 100n }).ok).toBe(true);
  });
});

describe('generational override (grand-clones)', () => {
  it('is a hard 3%, paid out of the cut -- the total never exceeds the flat 10%', () => {
    expect(GRANDCLONE_OVERRIDE_PCT).toBe(3);
    // Generation 1: no override, no parent share, whole cut to Billy.
    const g1 = computeFranchiseRouting(25_000, { generation: 1, parentCloneWallet: null });
    expect(g1.totalCutCents).toBe(2_500);
    expect(g1.overrideCents).toBe(0);
    expect(g1.parentShareCents).toBe(0);
    expect(g1.billyShareCents).toBe(2_500);
    // Generation 2: 7% parent / 3% Billy, still 10% in total.
    const g2 = computeFranchiseRouting(25_000, { generation: 2, parentCloneWallet: PARENT });
    expect(g2.totalCutCents).toBe(2_500);
    expect(g2.overrideCents).toBe(750); // $7.50 on $250
    expect(g2.parentShareCents).toBe(1_750); // $17.50
    expect(g2.billyShareCents).toBe(750);
    // Generation 3 splits the same way.
    const g3 = computeFranchiseRouting(25_000, { generation: 3, parentCloneWallet: PARENT });
    expect(g3.overrideCents).toBe(750);
    expect(g3.parentShareCents).toBe(1_750);
    // Generation 4: the parent share reverts to Billy (no pyramid).
    const g4 = computeFranchiseRouting(25_000, { generation: 4, parentCloneWallet: PARENT });
    expect(g4.parentShareCents).toBe(0);
    expect(g4.billyShareCents).toBe(2_500);
    expect(g4.overrideCents).toBe(750); // the override is inside Billy's share
    // A grand-clone with no parent on record routes the whole cut to Billy.
    const g2NoParent = computeFranchiseRouting(25_000, { generation: 2, parentCloneWallet: null });
    expect(g2NoParent.parentShareCents).toBe(0);
    expect(g2NoParent.billyShareCents).toBe(2_500);
  });

  it('a mocked grand-clone settlement of $250 routes the clone cut and the $7.50 override in the record', async () => {
    const sent: TransferRequest[] = [];
    const wallet: WalletPort = {
      address: CLONE,
      signMessage: async () => '0xmocksignature',
      async sendTransfer(req) {
        sent.push(req);
        return { txHash: `0xrouted${sent.length}` };
      },
    };
    const chain: ChainReader = {
      async findTransfer() {
        return null;
      },
      async getBlockNumber() {
        return 200n;
      },
      async getTokenBalance() {
        return 25_000_000n; // $25.00 on hand
      },
    };
    const gate = new TreasuryGate(BILLY_TREASURY_POLICY, new SpendLedger());
    const entry: ConfirmedPaymentEntry = {
      jobRef: 'job-grand-1',
      venue: 'mock-venue',
      payer: '0x2222222222222222222222222222222222222222',
      grossCents: 25_000, // $250 confirmed, settled by a grand-clone
      refundedCents: 0,
      deliveryGateResult: 'PASS',
      paymentTxHash: '0xinbound-grand',
      confirmedAt: '2026-12-12T00:00:00.000Z',
    };
    const record = await settleConfirmedPayment(entry, {
      gate,
      wallet,
      chain,
      activationGate: activatedGate(gate),
      lineage: { generation: 2, parentCloneWallet: PARENT },
    });
    expect(record).not.toBeNull();
    expect(record?.generation).toBe(2);
    expect(record?.franchiseCutCents).toBe(2_500); // the clone cut: flat 10% of $250
    expect(record?.generationalOverrideCents).toBe(750); // the override: 3% of $250 = $7.50
    expect(record?.billyShareCents).toBe(750);
    expect(record?.parentShareCents).toBe(1_750);
    expect(record?.parentWallet).toBe(PARENT);
    expect(record?.skimDecision?.allow).toBe(true);
    expect(record?.parentShareDecision?.allow).toBe(true);
    expect(record?.skimTxHash).toBeTruthy();
    expect(record?.parentShareTxHash).toBeTruthy();
    // Both legs actually routed, in code, at settlement:
    expect(sent).toHaveLength(2);
    const toBilly = sent.find((s) => s.to.toLowerCase() === BILLY_FRANCHISE_WALLET.toLowerCase());
    const toParent = sent.find((s) => s.to.toLowerCase() === PARENT.toLowerCase());
    expect(toBilly?.amountMicro).toBe(7_500_000n); // $7.50 override to Billy
    expect(toParent?.amountMicro).toBe(17_500_000n); // $17.50 parent share
    // Retained is unchanged by the split: 250 - 25 (agency) - 25 (cut) = $200.
    expect(record?.cloneRetainedCents).toBe(20_000);
  });

  it('the signed report payload carries the generation and the override amount', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'clone-grand-report-'));
    const client = new AgencyReportClient({
      cloneId: 'grand-clone',
      cloneWallet: CLONE,
      outboxPath: join(dir, 'outbox.jsonl'),
      signer: async (m) => `0xsig:${m.length}`,
      lineage: { generation: 2, parentCloneWallet: PARENT },
    });
    const entry: ConfirmedPaymentEntry = {
      jobRef: 'job-grand-2',
      venue: 'mock-venue',
      payer: '0x2222222222222222222222222222222222222222',
      grossCents: 25_000,
      refundedCents: 0,
      deliveryGateResult: 'PASS',
      paymentTxHash: '0xinbound-grand-2',
      confirmedAt: '2026-12-12T00:00:00.000Z',
    };
    const report = await client.buildReport(entry);
    expect(report).not.toBeNull();
    expect(report?.generation).toBe(2);
    expect(report?.generationalOverride.pct).toBe(3);
    expect(report?.generationalOverride.amountCents).toBe(750);
    expect(report?.generationalOverride.to.toLowerCase()).toBe(BILLY_FRANCHISE_WALLET.toLowerCase());
    expect(report?.parentShare).toEqual({ amountCents: 1_750, to: PARENT });
    expect(report?.franchiseCut.amountCents).toBe(2_500);
    // The fields are inside the signed payload, not just on the object:
    const { signature: _sig, ...unsigned } = report!;
    const payload = canonicalReportPayload(unsigned);
    expect(payload).toContain('"generation":2');
    expect(payload).toContain('"amountCents":750');
  });

  it('an unregistered grand-clone still sends nothing', async () => {
    const sent: TransferRequest[] = [];
    const wallet: WalletPort = {
      address: CLONE,
      signMessage: async () => '0xmocksignature',
      async sendTransfer(req) {
        sent.push(req);
        return { txHash: '0xnever' };
      },
    };
    const chain: ChainReader = {
      async findTransfer() {
        return null;
      },
      async getBlockNumber() {
        return 200n;
      },
      async getTokenBalance() {
        return 25_000_000n;
      },
    };
    const gate = new TreasuryGate(BILLY_TREASURY_POLICY, new SpendLedger());
    const unregistered = new ActivationGate(gate); // no receipt: never registered
    expect(unregistered.activated).toBe(false);
    const entry: ConfirmedPaymentEntry = {
      jobRef: 'job-grand-3',
      venue: 'mock-venue',
      payer: '0x2222222222222222222222222222222222222222',
      grossCents: 25_000,
      refundedCents: 0,
      deliveryGateResult: 'PASS',
      paymentTxHash: '0xinbound-grand-3',
      confirmedAt: '2026-12-12T00:00:00.000Z',
    };
    const record = await settleConfirmedPayment(entry, {
      gate,
      wallet,
      chain,
      activationGate: unregistered,
      lineage: { generation: 2, parentCloneWallet: PARENT },
    });
    expect(record).toBeNull();
    expect(sent).toHaveLength(0);
  });
});
