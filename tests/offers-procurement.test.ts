// tests/offers-procurement.test.ts
// Proposal and Procurement Factory (mechanism 3): the verified-
// facts exporter emits only ledger-backed numbers, the hard block
// stops fabricated and superlative claims, operator-supplied
// material stays labelled, and the 2% win fee recognizes only on
// a matching confirmed payment.

import { describe, expect, it } from 'vitest';
import type { ConfirmedPaymentEntry } from '../src/ledger/agencyLedger.js';
import {
  PURSUIT_FEE_CENTS,
  UnbackedClaimError,
  assertExportable,
  buildPursuitPackage,
  createPursuit,
  exportVerifiedFacts,
  transitionWinFee,
  type OperatorDocument,
  type ProposedClaim,
  type Pursuit,
} from '../src/offers/procurement.js';

// Hand-computed fixture: entries 1 and 2 count (net positive,
// gate PASS). Entry 3 fails the gate; entry 4 is fully refunded.
// Confirmed count = 2, confirmed gross = 10_000 + 5_000 = 15_000,
// venues = VenueA + VenueB, gate passes = 2,
// hashes = 0xtx1 + 0xtx2, range 2026-01-05 .. 2026-02-10.
const ENTRIES: ConfirmedPaymentEntry[] = [
  {
    jobRef: 'job-a',
    venue: 'VenueA',
    payer: '0xbuyer1',
    grossCents: 10_000,
    refundedCents: 0,
    deliveryGateResult: 'PASS',
    paymentTxHash: '0xtx1',
    confirmedAt: '2026-01-05T00:00:00.000Z',
  },
  {
    jobRef: 'job-b',
    venue: 'VenueB',
    payer: '0xbuyer2',
    grossCents: 5_000,
    refundedCents: 1_000,
    deliveryGateResult: 'PASS',
    paymentTxHash: '0xtx2',
    confirmedAt: '2026-02-10T00:00:00.000Z',
  },
  {
    jobRef: 'job-c',
    venue: 'VenueA',
    payer: '0xbuyer3',
    grossCents: 7_000,
    refundedCents: 0,
    deliveryGateResult: 'FAIL',
    paymentTxHash: '0xtx3',
    confirmedAt: '2026-03-01T00:00:00.000Z',
  },
  {
    jobRef: 'job-d',
    venue: 'VenueC',
    payer: '0xbuyer4',
    grossCents: 3_000,
    refundedCents: 3_000,
    deliveryGateResult: 'PASS',
    paymentTxHash: '0xtx4',
    confirmedAt: '2026-03-02T00:00:00.000Z',
  },
];

const OPERATOR_DOCS: OperatorDocument[] = [
  { kind: 'operator-supplied', label: 'Operator insurance certificate', ref: 'op-doc-1' },
];

function makePursuit(): Pursuit {
  return createPursuit({
    id: 'pursuit-1',
    cloneWallet: '0x1111111111111111111111111111111111111111',
    buyerRef: 'buyer-1',
    opportunityRef: 'opp-1',
    pursuitFeeTxHash: '0xfee',
  });
}

function winEntry(overrides: Partial<ConfirmedPaymentEntry> = {}): ConfirmedPaymentEntry {
  return {
    jobRef: 'pursuit-1',
    venue: 'VenueA',
    payer: '0xbuyer1',
    grossCents: 200_000,
    refundedCents: 0,
    deliveryGateResult: 'PASS',
    paymentTxHash: '0xwin',
    confirmedAt: '2026-04-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('verified-facts exporter', () => {
  it('emits only ledger-backed numbers matching the fixture entries', () => {
    const facts = exportVerifiedFacts(ENTRIES, OPERATOR_DOCS);
    expect(facts.confirmedPaymentCount).toBe(2);
    expect(facts.totalConfirmedGrossCents).toBe(15_000);
    expect(facts.venues).toEqual(['VenueA', 'VenueB']);
    expect(facts.dateRange).toEqual({
      from: '2026-01-05T00:00:00.000Z',
      to: '2026-02-10T00:00:00.000Z',
    });
    expect(facts.deliveryGatePassCount).toBe(2);
    expect(facts.paymentTxHashes).toEqual(['0xtx1', '0xtx2']);
    // Every ledger claim is backed only by the confirmed hashes:
    // the FAIL and fully-refunded hashes never appear.
    for (const claim of facts.claims.filter((c) => c.backedBy === 'ledger')) {
      expect(claim.refs).toEqual(['0xtx1', '0xtx2']);
    }
    expect(facts.claims.some((c) => c.claim.includes('15000 cents'))).toBe(true);
  });

  it('labels operator-supplied documents as operator-supplied, never verified', () => {
    const facts = exportVerifiedFacts(ENTRIES, OPERATOR_DOCS);
    const docClaims = facts.claims.filter((c) => c.backedBy === 'operator-supplied');
    expect(docClaims).toHaveLength(1);
    expect(docClaims[0].claim).toContain('Operator insurance certificate');
    expect(docClaims[0].refs).toEqual(['op-doc-1']);
  });

  it('emits zeroes and no ledger claims for an empty entry set', () => {
    const facts = exportVerifiedFacts([], []);
    expect(facts.confirmedPaymentCount).toBe(0);
    expect(facts.totalConfirmedGrossCents).toBe(0);
    expect(facts.venues).toEqual([]);
    expect(facts.dateRange).toBeNull();
    expect(facts.paymentTxHashes).toEqual([]);
    expect(facts.claims).toEqual([]);
  });
});

describe('assertExportable hard block', () => {
  it('blocks a fabricated claim with a fake tx ref', () => {
    const claims: ProposedClaim[] = [
      { text: 'Completed 2 confirmed payments', backedBy: 'ledger', refs: ['0xfake'] },
    ];
    try {
      assertExportable(claims, ENTRIES, OPERATOR_DOCS);
      expect.unreachable('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(UnbackedClaimError);
      const blocked = (err as UnbackedClaimError).blocked;
      expect(blocked).toHaveLength(1);
      expect(blocked[0].reasons.join(' ')).toContain('paymentTxHash');
    }
  });

  it('blocks superlative claims', () => {
    for (const text of [
      'An industry-leading delivery record',
      'A best-in-class team',
      'Results guaranteed',
      'An award-winning service',
    ]) {
      expect(() =>
        assertExportable([{ text, backedBy: 'ledger', refs: ['0xtx1'] }], ENTRIES, OPERATOR_DOCS),
      ).toThrow(UnbackedClaimError);
    }
    // 'proven track record' is blocked when unbacked: no refs, or
    // refs that do not resolve.
    for (const refs of [[], ['0xfake']]) {
      expect(() =>
        assertExportable(
          [{ text: 'A proven track record of delivery', backedBy: 'ledger', refs }],
          ENTRIES,
          OPERATOR_DOCS,
        ),
      ).toThrow(UnbackedClaimError);
    }
  });

  it('passes operator-supplied claims, labelled operator-supplied', () => {
    const claims: ProposedClaim[] = [
      {
        text: 'Operator holds the certificate at op-doc-1',
        backedBy: 'operator-supplied',
        refs: ['op-doc-1'],
      },
      {
        text: 'An award-winning service, per the operator-supplied certificate',
        backedBy: 'operator-supplied',
        refs: ['op-doc-1'],
      },
    ];
    expect(() => assertExportable(claims, ENTRIES, OPERATOR_DOCS)).not.toThrow();
  });

  it('passes a ledger claim whose refs resolve, including a backed track-record claim', () => {
    const claims: ProposedClaim[] = [
      { text: '2 confirmed payments totalling 15000 cents', backedBy: 'ledger', refs: ['0xtx1', '0xtx2'] },
      { text: 'A proven track record: 2 confirmed payments', backedBy: 'ledger', refs: ['0xtx1'] },
    ];
    expect(() => assertExportable(claims, ENTRIES, OPERATOR_DOCS)).not.toThrow();
  });

  it('buildPursuitPackage throws on a blocked claim so it can never leave', () => {
    const facts = exportVerifiedFacts(ENTRIES, OPERATOR_DOCS);
    expect(() =>
      buildPursuitPackage(makePursuit(), facts, {
        capabilityStatementClaims: [
          { text: 'Fabricated history', backedBy: 'ledger', refs: ['0xnotreal'] },
        ],
        pricingSchedule: 'Fixed schedule',
        complianceAttachmentRefs: ['op-doc-1'],
        deliveryPlan: 'Deliver in stages',
      }),
    ).toThrow(UnbackedClaimError);
  });

  it('buildPursuitPackage assembles a versioned package from clean claims', () => {
    const facts = exportVerifiedFacts(ENTRIES, OPERATOR_DOCS);
    const pkg = buildPursuitPackage(makePursuit(), facts, {
      capabilityStatementClaims: [
        { text: '2 confirmed payments', backedBy: 'ledger', refs: ['0xtx1', '0xtx2'] },
      ],
      pricingSchedule: 'Fixed schedule',
      complianceAttachmentRefs: ['op-doc-1'],
      deliveryPlan: 'Deliver in stages',
    });
    expect(pkg.pursuitId).toBe('pursuit-1');
    expect(pkg.version).toBe(1);
    expect(pkg.packageVersion).toBe(1);
    expect(pkg.pursuitFeeCents).toBe(14_900);
    expect(pkg.winFeePct).toBe(2);
    expect(pkg.facts.confirmedPaymentCount).toBe(2);
  });
});

describe('pursuit record', () => {
  it('cannot be created without a fee payment ref', () => {
    expect(() =>
      createPursuit({
        id: 'pursuit-x',
        cloneWallet: '0x1111111111111111111111111111111111111111',
        buyerRef: 'buyer-1',
        opportunityRef: 'opp-1',
        pursuitFeeTxHash: '',
      }),
    ).toThrow(/fee/);
    expect(PURSUIT_FEE_CENTS).toBe(14_900);
    expect(makePursuit().pursuitFeeCents).toBe(14_900);
  });
});

describe('win fee state', () => {
  it('stays 0 through won until a matching confirmed payment arrives, then recognizes exactly 2%', () => {
    let pursuit = makePursuit();
    expect(pursuit.winFeeState).toBe('PENDING_OUTCOME');
    expect(pursuit.winFeeRecognizedCents).toBe(0);

    pursuit = transitionWinFee(pursuit, { type: 'outcome_won', contractCents: 200_000 });
    expect(pursuit.winFeeState).toBe('AWAITING_PAYMENT');
    expect(pursuit.winFeeDueCents).toBe(4_000); // 2% of 200_000
    expect(pursuit.winFeeRecognizedCents).toBe(0);

    pursuit = transitionWinFee(pursuit, { type: 'payment_confirmed', entry: winEntry() });
    expect(pursuit.winFeeState).toBe('RECOGNIZED');
    expect(pursuit.winFeeRecognizedCents).toBe(4_000);
  });

  it('does not recognize on a mismatched jobRef', () => {
    let pursuit = transitionWinFee(makePursuit(), {
      type: 'outcome_won',
      contractCents: 200_000,
    });
    pursuit = transitionWinFee(pursuit, {
      type: 'payment_confirmed',
      entry: winEntry({ jobRef: 'someone-else' }),
    });
    expect(pursuit.winFeeState).toBe('AWAITING_PAYMENT');
    expect(pursuit.winFeeRecognizedCents).toBe(0);
  });

  it('does not recognize on a matching entry that does not count as a confirmed payment', () => {
    let pursuit = transitionWinFee(makePursuit(), {
      type: 'outcome_won',
      contractCents: 200_000,
    });
    pursuit = transitionWinFee(pursuit, {
      type: 'payment_confirmed',
      entry: winEntry({ deliveryGateResult: 'FAIL' }),
    });
    expect(pursuit.winFeeRecognizedCents).toBe(0);
    pursuit = transitionWinFee(pursuit, {
      type: 'payment_confirmed',
      entry: winEntry({ refundedCents: 200_000 }),
    });
    expect(pursuit.winFeeRecognizedCents).toBe(0);
  });

  it('a lost pursuit is VOID and recognizes 0 forever', () => {
    let pursuit = transitionWinFee(makePursuit(), { type: 'outcome_lost' });
    expect(pursuit.winFeeState).toBe('VOID');
    expect(pursuit.winFeeRecognizedCents).toBe(0);
    pursuit = transitionWinFee(pursuit, { type: 'payment_confirmed', entry: winEntry() });
    expect(pursuit.winFeeState).toBe('VOID');
    expect(pursuit.winFeeRecognizedCents).toBe(0);
  });
});
