// tests/offers-ordinals.test.ts
// Genesis Ordinal Auction (mechanism 2) coverage, INCLUDING the
// inertness proofs: the ordinal is provenance only, so exercising
// the allocator -- auction close and winner assignment included --
// must leave the boot terms hash byte-identical, the hard franchise
// constants untouched, and the activation transfer for a clone with
// a Genesis ordinal exactly equal to one without.

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildActivationTransfer } from '../src/activation/activationPayment.js';
import {
  ACTIVATION_AMOUNT_USD,
  BILLY_FRANCHISE_WALLET,
  CLONE_FRANCHISE_CUT_PCT,
} from '../src/activation/constants.js';
import { franchiseTermsHash, writeTermsAcknowledgment } from '../src/activation/terms.js';
import {
  AUCTION_RULES_COPY,
  GENESIS_ORDINAL_MAX,
  GENESIS_PROVENANCE_DISCLOSURE,
  OrdinalAllocator,
  ordinalAffectsTerms,
  registryRecordWithOrdinal,
} from '../src/offers/ordinals.js';

const WINNER = '0x1111111111111111111111111111111111111111';
const LOSER = '0x2222222222222222222222222222222222222222';
const PLAIN = '0x3333333333333333333333333333333333333333';
const CLOSES = '2026-12-20T00:00:00.000Z';

function auctionedAllocator(): OrdinalAllocator {
  const allocator = new OrdinalAllocator();
  allocator.openAuction({ closesAt: CLOSES });
  allocator.placeBid({ bidderWallet: WINNER, ordinal: 7, amountCents: 5_000, at: '2026-12-13T00:00:00.000Z' });
  allocator.placeBid({ bidderWallet: LOSER, ordinal: 7, amountCents: 4_000, at: '2026-12-13T01:00:00.000Z' });
  return allocator;
}

describe('the Genesis reservation', () => {
  it('reserves ordinals 1..100 at construction; the first ordinary sequence is 101', () => {
    expect(GENESIS_ORDINAL_MAX).toBe(100);
    const allocator = new OrdinalAllocator();
    expect(allocator.nextOrdinarySequence).toBe(101);
    // (d) assignOrdinary never hands out 1..100.
    expect(allocator.assignOrdinary()).toBe(101);
    expect(allocator.assignOrdinary(PLAIN)).toBe(102);
    expect(allocator.assignOrdinary()).toBe(103);
    for (let i = 0; i < 50; i++) {
      expect(allocator.assignOrdinary()).toBeGreaterThan(100);
    }
    expect(allocator.ordinarySeqOf(PLAIN)).toBe(102);
  });

  it('the provenance disclosure and auction rules carry the inertness disclosure verbatim', () => {
    expect(GENESIS_PROVENANCE_DISCLOSURE).toBe(
      'Provenance only. This ordinal confers no routing priority, no earnings advantage, and no credential claim.',
    );
    expect(AUCTION_RULES_COPY).toContain(GENESIS_PROVENANCE_DISCLOSURE);
    expect(AUCTION_RULES_COPY).toContain('ties are broken by the earliest bid timestamp');
    expect(ordinalAffectsTerms()).toBe(false);
  });
});

describe('the auction', () => {
  it('(f) rejects a bid below the $25 minimum', () => {
    const allocator = new OrdinalAllocator();
    allocator.openAuction({ closesAt: CLOSES });
    expect(() =>
      allocator.placeBid({ bidderWallet: WINNER, ordinal: 1, amountCents: 2_499, at: '2026-12-13T00:00:00.000Z' }),
    ).toThrow(/below the minimum bid/);
    expect(
      allocator.placeBid({ bidderWallet: WINNER, ordinal: 1, amountCents: 2_500, at: '2026-12-13T00:00:00.000Z' }),
    ).toBeTruthy();
  });

  it('rejects bids after the close and ordinals outside 1..100', () => {
    const allocator = auctionedAllocator();
    expect(() =>
      allocator.placeBid({ bidderWallet: WINNER, ordinal: 8, amountCents: 5_000, at: CLOSES }),
    ).toThrow(/after the auction close/);
    expect(() =>
      allocator.placeBid({ bidderWallet: WINNER, ordinal: 101, amountCents: 5_000, at: '2026-12-13T00:00:00.000Z' }),
    ).toThrow(/1\.\.100/);
    expect(() =>
      allocator.placeBid({ bidderWallet: WINNER, ordinal: 0, amountCents: 5_000, at: '2026-12-13T00:00:00.000Z' }),
    ).toThrow(/1\.\.100/);
  });

  it('(e) breaks a tie by the earliest bid timestamp, not by insertion order', () => {
    const allocator = new OrdinalAllocator();
    allocator.openAuction({ closesAt: CLOSES });
    // The later bid is placed FIRST in the log; the earlier-timestamped
    // bid of the same amount must still win.
    allocator.placeBid({ bidderWallet: LOSER, ordinal: 3, amountCents: 5_000, at: '2026-12-14T00:00:00.000Z' });
    allocator.placeBid({ bidderWallet: WINNER, ordinal: 3, amountCents: 5_000, at: '2026-12-13T00:00:00.000Z' });
    const winners = allocator.closeAuction(CLOSES);
    expect(winners).toHaveLength(1);
    expect(winners[0].bidderWallet).toBe(WINNER);
    expect(winners[0].bidAt).toBe('2026-12-13T00:00:00.000Z');
  });

  it('the highest bid wins, and closing assigns nothing by itself', () => {
    const allocator = auctionedAllocator();
    const winners = allocator.closeAuction(CLOSES);
    expect(winners).toEqual([
      { ordinal: 7, bidderWallet: WINNER, amountCents: 5_000, bidAt: '2026-12-13T00:00:00.000Z' },
    ]);
    // Bids alone never assign:
    expect(allocator.genesisAssignmentOf(7)).toBeNull();
    expect(allocator.genesisOrdinalOf(WINNER)).toBeNull();
  });

  it('(g) a winner is not assigned without a confirmed payment reference', () => {
    const allocator = auctionedAllocator();
    allocator.closeAuction(CLOSES);
    expect(() => allocator.assignGenesisWinner({ ordinal: 7, cloneWallet: WINNER })).toThrow(/paymentTxHash/);
    expect(() => allocator.assignGenesisWinner({ ordinal: 7, cloneWallet: WINNER, paymentTxHash: '' })).toThrow(
      /paymentTxHash/,
    );
    expect(allocator.genesisAssignmentOf(7)).toBeNull();
    // The losing wallet cannot claim the ordinal even with a payment ref:
    expect(() =>
      allocator.assignGenesisWinner({ ordinal: 7, cloneWallet: LOSER, paymentTxHash: '0xpay' }),
    ).toThrow(/different wallet/);
    const assignment = allocator.assignGenesisWinner({
      ordinal: 7,
      cloneWallet: WINNER,
      paymentTxHash: '0xconfirmedpay',
      at: '2026-12-21T00:00:00.000Z',
    });
    expect(assignment.ordinal).toBe(7);
    expect(assignment.winningBidCents).toBe(5_000);
    expect(allocator.genesisOrdinalOf(WINNER)).toBe(7);
    // And it cannot be assigned twice:
    expect(() =>
      allocator.assignGenesisWinner({ ordinal: 7, cloneWallet: WINNER, paymentTxHash: '0xagain' }),
    ).toThrow(/already assigned/);
  });

  it('state round-trips through toJSON/fromJSON', () => {
    const allocator = auctionedAllocator();
    allocator.assignOrdinary(PLAIN);
    allocator.closeAuction(CLOSES);
    allocator.assignGenesisWinner({ ordinal: 7, cloneWallet: WINNER, paymentTxHash: '0xpay' });
    const restored = OrdinalAllocator.fromJSON(JSON.stringify(allocator.toJSON()));
    expect(restored.genesisOrdinalOf(WINNER)).toBe(7);
    expect(restored.ordinarySeqOf(PLAIN)).toBe(101);
    expect(restored.assignOrdinary()).toBe(102);
    expect(restored.winnerOf(7)?.bidderWallet).toBe(WINNER);
  });
});

describe('the registry record', () => {
  it('carries a Genesis ordinal in `ordinal` and an ordinary sequence in `ordinarySeq`', () => {
    const genesis = registryRecordWithOrdinal(
      { cloneWallet: WINNER, txHash: '0xactivation', confirmedAt: '2026-12-21T00:00:00.000Z' },
      7,
    );
    expect(genesis).toEqual({
      cloneWallet: WINNER,
      ordinal: 7,
      ordinarySeq: null,
      registeredAt: '2026-12-21T00:00:00.000Z',
      activationTxHash: '0xactivation',
    });
    const ordinary = registryRecordWithOrdinal(
      { cloneWallet: PLAIN, txHash: '0xactivation2', confirmedAt: '2026-12-21T00:00:00.000Z' },
      101,
    );
    expect(ordinary.ordinal).toBeNull();
    expect(ordinary.ordinarySeq).toBe(101);
    const none = registryRecordWithOrdinal(
      { cloneWallet: PLAIN, txHash: '0xactivation2', confirmedAt: '2026-12-21T00:00:00.000Z' },
      null,
    );
    expect(none.ordinal).toBeNull();
    expect(none.ordinarySeq).toBeNull();
  });
});

describe('INERTNESS PROOFS: the ordinal changes no term, constant, or payment', () => {
  it('(a) the boot terms hash stays byte-identical after allocator operations', () => {
    const before = franchiseTermsHash();
    const allocator = auctionedAllocator();
    allocator.assignOrdinary(PLAIN);
    allocator.closeAuction(CLOSES);
    allocator.assignGenesisWinner({ ordinal: 7, cloneWallet: WINNER, paymentTxHash: '0xpay' });
    expect(franchiseTermsHash()).toBe(before);
    expect(franchiseTermsHash()).toBe('5e810f862984db2c2fc422376a01b8db1c1101f3d745b04d96b781b8bed6cd4c');
  });

  it('(b) the hard franchise constants are unchanged after auction close and winner assignment', () => {
    const allocator = auctionedAllocator();
    allocator.closeAuction(CLOSES);
    allocator.assignGenesisWinner({ ordinal: 7, cloneWallet: WINNER, paymentTxHash: '0xpay' });
    expect(ACTIVATION_AMOUNT_USD).toBe(5);
    expect(BILLY_FRANCHISE_WALLET).toBe('0x3e4A8723fCbF79359bD6671AFfCb441de63Ba2c1');
    expect(CLONE_FRANCHISE_CUT_PCT).toBe(10);
  });

  it('(c) buildActivationTransfer is identical for a clone with a Genesis ordinal vs without', () => {
    const allocator = auctionedAllocator();
    allocator.closeAuction(CLOSES);
    allocator.assignGenesisWinner({ ordinal: 7, cloneWallet: WINNER, paymentTxHash: '0xpay' });
    const genesisRecord = registryRecordWithOrdinal(
      { cloneWallet: WINNER, txHash: '0xact-win', confirmedAt: '2026-12-21T00:00:00.000Z' },
      allocator.genesisOrdinalOf(WINNER),
    );
    const plainRecord = registryRecordWithOrdinal(
      { cloneWallet: PLAIN, txHash: '0xact-plain', confirmedAt: '2026-12-21T00:00:00.000Z' },
      allocator.assignOrdinary(PLAIN),
    );
    expect(genesisRecord.ordinal).toBe(7);
    expect(plainRecord.ordinal).toBeNull();

    // Mock the terms acknowledgment the way the settlement tests do:
    // a real acknowledgment written to local state per clone wallet.
    const dirA = mkdtempSync(join(tmpdir(), 'clone-ordinal-terms-a-'));
    const dirB = mkdtempSync(join(tmpdir(), 'clone-ordinal-terms-b-'));
    const ackGenesis = writeTermsAcknowledgment(dirA, genesisRecord.cloneWallet);
    const ackPlain = writeTermsAcknowledgment(dirB, plainRecord.cloneWallet);

    const transferGenesis = buildActivationTransfer(ackGenesis);
    const transferPlain = buildActivationTransfer(ackPlain);
    expect(transferGenesis).toEqual(transferPlain);
    expect(transferGenesis).toEqual({
      to: BILLY_FRANCHISE_WALLET,
      token: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
      amountMicro: 5_000_000n,
      chainId: 8453,
    });
  });
});
