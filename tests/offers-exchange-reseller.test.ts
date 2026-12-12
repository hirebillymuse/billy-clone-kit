// tests/offers-exchange-reseller.test.ts
// Mechanism 10 (Clone Exchange Concierge, offers/exchange.ts) and
// mechanism 17 (Solutions Partner Reseller License,
// offers/reseller.ts): listing eligibility on confirmed payments
// only, the mechanical valuation worksheet, the sale state machine
// and 3% commission, the 20% reseller fee share, and the
// partner-materials claim check.

import { describe, expect, it } from 'vitest';
import type { ConfirmedPaymentEntry } from '../src/ledger/agencyLedger.js';
import { offerById } from '../src/offers/catalog.js';
import {
  COMMISSION_PCT,
  LISTING_FEE_CENTS,
  MECHANICAL_RANGE_LABEL,
  TRANSFER_ROYALTY_PCT,
  conciergeCommissionCents,
  createListing,
  transferChecklist,
  transitionListing,
  valuationWorksheet,
} from '../src/offers/exchange.js';
import {
  FEE_SHARE_PCT,
  LICENSE_FEE_CENTS,
  checkPartnerMaterials,
  issueLicense,
  reportDeploymentFees,
  setLicenseState,
} from '../src/offers/reseller.js';

function entry(overrides: Partial<ConfirmedPaymentEntry>): ConfirmedPaymentEntry {
  return {
    jobRef: 'job-x',
    venue: 'test-venue',
    payer: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    grossCents: 0,
    refundedCents: 0,
    deliveryGateResult: 'PASS',
    paymentTxHash: '0xtx',
    confirmedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

// Worksheet fixture, anchored at 2026-12-12:
//  - e1 net 10_000, 2026-12-01 (inside trailing 90 days)
//  - e2 net  4_000, 2026-11-15 (inside)
//  - e3 net 20_000, 2026-06-01 (outside)
//  - e4 fully refunded (does not count), e5 gate FAIL (does not count)
const FIXTURE: ConfirmedPaymentEntry[] = [
  entry({ jobRef: 'e1', grossCents: 10_000, confirmedAt: '2026-12-01T00:00:00.000Z' }),
  entry({ jobRef: 'e2', grossCents: 5_000, refundedCents: 1_000, confirmedAt: '2026-11-15T00:00:00.000Z' }),
  entry({ jobRef: 'e3', grossCents: 20_000, confirmedAt: '2026-06-01T00:00:00.000Z' }),
  entry({ jobRef: 'e4', grossCents: 7_000, refundedCents: 7_000, confirmedAt: '2026-12-05T00:00:00.000Z' }),
  entry({ jobRef: 'e5', grossCents: 9_000, deliveryGateResult: 'FAIL', confirmedAt: '2026-12-06T00:00:00.000Z' }),
];
const AS_OF = '2026-12-12T00:00:00.000Z';

describe('exchange concierge (mechanism 10)', () => {
  it('constants match the catalog offer', () => {
    const offer = offerById('exchange_concierge_listing');
    expect(LISTING_FEE_CENTS).toBe(4_900);
    expect(LISTING_FEE_CENTS).toBe(offer.priceCents);
    expect(COMMISSION_PCT).toBe(3);
    expect(COMMISSION_PCT).toBe(offer.pct);
    // The registry transfer royalty is separate and already
    // catalogued; the exchange only references it.
    expect(TRANSFER_ROYALTY_PCT).toBe(2);
  });

  it('listing is refused with zero confirmed payments', () => {
    expect(() =>
      createListing({
        cloneWallet: '0xclone',
        entries: [entry({ jobRef: 'r', grossCents: 5_000, refundedCents: 5_000 })],
        askingPriceCents: 100_000,
        listingFeeTxHash: '0xfee',
        at: AS_OF,
      }),
    ).toThrow(/no confirmed payment/);
    expect(() =>
      createListing({
        cloneWallet: '0xclone',
        entries: [],
        askingPriceCents: 100_000,
        listingFeeTxHash: '0xfee',
        at: AS_OF,
      }),
    ).toThrow(/no confirmed payment/);
  });

  it('listing is refused without the listing fee ref', () => {
    expect(() =>
      createListing({
        cloneWallet: '0xclone',
        entries: FIXTURE,
        askingPriceCents: 100_000,
        listingFeeTxHash: '',
        at: AS_OF,
      }),
    ).toThrow(/listing fee/);
  });

  it('a listing with a confirmed payment and the fee ref is admitted as LISTED', () => {
    const listing = createListing({
      cloneWallet: '0xclone',
      entries: FIXTURE,
      askingPriceCents: 100_000,
      listingFeeTxHash: '0xfee',
      at: AS_OF,
    });
    expect(listing.state).toBe('LISTED');
    expect(listing.listingFeeCents).toBe(LISTING_FEE_CENTS);
    expect(listing.worksheet.confirmedJobCount).toBe(3);
  });

  it('worksheet numbers match the fixture and carry the mechanical label', () => {
    const ws = valuationWorksheet(FIXTURE, AS_OF);
    expect(ws.confirmedGrossCents).toBe(34_000);
    expect(ws.confirmedJobCount).toBe(3);
    expect(ws.trailing90DayGrossCents).toBe(14_000);
    expect(ws.medianJobSizeCents).toBe(10_000);
    expect(ws.suggestedLowCents).toBe(6 * 14_000);
    expect(ws.suggestedHighCents).toBe(12 * 14_000);
    expect(ws.suggestedRangeLabel).toBe(MECHANICAL_RANGE_LABEL);
    expect(ws.suggestedRangeLabel).toMatch(/not an appraisal/);
  });

  it('commission is 3% of the sale price, floored', () => {
    expect(conciergeCommissionCents(1_000_000)).toBe(30_000); // $10,000 sale
    expect(conciergeCommissionCents(10_050)).toBe(301); // floor of 301.5
    expect(conciergeCommissionCents(100)).toBe(3);
  });

  it('state machine: LISTED -> SOLD is rejected (a sale must pass UNDER_OFFER and IN_TRANSFER)', () => {
    // Design rule, documented in exchange.ts: the commission is
    // earned on a completed sale and the transfer checklist is the
    // completion path, so closing requires the offer and transfer
    // steps -- there is no direct LISTED -> SOLD jump.
    const listing = createListing({
      cloneWallet: '0xclone',
      entries: FIXTURE,
      askingPriceCents: 100_000,
      listingFeeTxHash: '0xfee',
      at: AS_OF,
    });
    expect(() => transitionListing(listing, 'SOLD', { salePriceCents: 90_000 })).toThrow(
      /invalid listing transition/,
    );
    expect(() => transitionListing(listing, 'IN_TRANSFER')).toThrow(/invalid listing transition/);

    const underOffer = transitionListing(listing, 'UNDER_OFFER');
    const inTransfer = transitionListing(underOffer, 'IN_TRANSFER');
    expect(() => transitionListing(inTransfer, 'SOLD')).toThrow(/salePriceCents is required/);
    const sold = transitionListing(inTransfer, 'SOLD', { salePriceCents: 90_000 });
    expect(sold.state).toBe('SOLD');
    expect(sold.salePriceCents).toBe(90_000);
    expect(sold.commissionCents).toBe(2_700); // 3% of $900
    // SOLD is terminal, and the input records were not mutated.
    expect(() => transitionListing(sold, 'WITHDRAWN')).toThrow(/invalid listing transition/);
    expect(listing.state).toBe('LISTED');
    expect(underOffer.state).toBe('UNDER_OFFER');
  });

  it('transfer checklist covers registry transfer, venue accounts, Q&A log, and history room', () => {
    const items = transferChecklist().join('\n').toLowerCase();
    expect(items).toContain('registry transfer');
    expect(items).toContain('venue accounts');
    expect(items).toContain('q&a log');
    expect(items).toContain('history room export');
  });
});

describe('solutions partner reseller license (mechanism 17)', () => {
  const licenseInput = {
    partnerId: 'partner-1',
    firmName: 'Acme Deployments LLC',
    licensedAt: AS_OF,
    termsAcknowledged: true,
    termsVersion: 'partner-terms-v1',
  };

  it('constants match the catalog offer', () => {
    const offer = offerById('reseller_license');
    expect(LICENSE_FEE_CENTS).toBe(29_900);
    expect(LICENSE_FEE_CENTS).toBe(offer.priceCents);
    expect(FEE_SHARE_PCT).toBe(20);
    expect(FEE_SHARE_PCT).toBe(offer.pct);
  });

  it('a license issues only with the terms ack and a terms version', () => {
    const license = issueLicense(licenseInput);
    expect(license.state).toBe('ACTIVE');
    expect(license.termsVersion).toBe('partner-terms-v1');
    expect(() => issueLicense({ ...licenseInput, termsAcknowledged: false })).toThrow(
      /acknowledgement/,
    );
    expect(() => issueLicense({ ...licenseInput, termsVersion: '' })).toThrow(/terms version/);
  });

  it('fee reporting: Billy share is 20% of the reported total', () => {
    const license = issueLicense(licenseInput);
    const result = reportDeploymentFees(license, [
      { clientRef: 'client-a', deploymentFeeCents: 10_000, at: AS_OF },
      { clientRef: 'client-b', deploymentFeeCents: 25_000, at: AS_OF },
    ]);
    expect(result.totalReportedCents).toBe(35_000);
    expect(result.billyShareCents).toBe(7_000);
    expect(result.perReport.map((r) => r.billyShareCents)).toEqual([2_000, 5_000]);
  });

  it('fee reports against a suspended license are refused', () => {
    const suspended = setLicenseState(issueLicense(licenseInput), 'SUSPENDED');
    expect(() =>
      reportDeploymentFees(suspended, [
        { clientRef: 'client-a', deploymentFeeCents: 10_000, at: AS_OF },
      ]),
    ).toThrow(/not ACTIVE/);
  });

  it('materials check flags earnings-guarantee language', () => {
    const check = checkPartnerMaterials('Our partners enjoy guaranteed earnings from day one.');
    expect(check.ok).toBe(false);
    expect(check.violations.join(' ')).toContain('earnings_guarantee_language');
  });

  it('materials check flags a partner claiming to be official Billy headquarters', () => {
    const check = checkPartnerMaterials(
      'We are the official Billy partner headquarters for the region.',
    );
    expect(check.ok).toBe(false);
    expect(check.violations.join(' ')).toContain('impersonation_claim');
  });

  it('materials check flags altered franchise terms (15% of everything, $25 registration)', () => {
    const cut = checkPartnerMaterials('Partners pay just 15% of everything to the network.');
    expect(cut.ok).toBe(false);
    expect(cut.violations.join(' ')).toContain('altered_franchise_cut');

    const reg = checkPartnerMaterials('Get started fast: registration is only $25.');
    expect(reg.ok).toBe(false);
    expect(reg.violations.join(' ')).toContain('altered_registration_fee');
  });

  it('materials check passes a clean partner blurb that restates the real terms', () => {
    const check = checkPartnerMaterials(
      'Licensed Solutions Partner reselling Billy clone deployment services to local firms. ' +
        'Franchise terms stay as published: 10% of everything and a $5 registration. ' +
        'No earnings guarantee -- this is deployment work, delivered in full.',
    );
    expect(check).toEqual({ ok: true, violations: [] });
  });
});
