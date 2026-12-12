// tests/offers-dealflow.test.ts
// Mechanisms 7, 11 and 12 working together as one deal flow:
// Deal Room early access (publicAt is always createdAt + 48h and
// briefs never carry buyer contact details), the Managed Deal
// Desk (screens before it recommends; the extra 5% success fee is
// desk-only and needs a prior attribution record), and Featured
// placement (max three, inseparable Paid placement label, organic
// ordering untouched).

import { beforeEach, describe, expect, it } from 'vitest';
import {
  MONTHLY_CENTS as DEAL_ROOM_MONTHLY_CENTS,
  bidLog,
  canSeeBrief,
  clearBidLog,
  isMemberAt,
  memberVisibleAt,
  publicVisibleAt,
  publishBrief,
  submitBid,
  validateBrief,
  type BuyerBriefInput,
  type DealRoomMembership,
} from '../src/offers/dealRoom.js';
import {
  MONTHLY_CENTS as DEAL_DESK_MONTHLY_CENTS,
  SUCCESS_FEE_PCT,
  attributeDeskJob,
  clearDeskAttributions,
  recordRecommendation,
  recordScreening,
  successFeeFor,
  transitionDeskOpportunity,
  type DeskOpportunity,
} from '../src/offers/dealDesk.js';
import {
  BLOCK_CENTS,
  MAX_FEATURED,
  createFeaturedPlacement,
  placeFeatured,
  renderFeaturedRail,
  type FeaturedPlacement,
} from '../src/offers/featured.js';

const T0 = '2026-12-12T00:00:00.000Z';
const HOUR = 3_600_000;
const iso = (ms: number) => new Date(Date.parse(T0) + ms).toISOString();

const WALLET_A = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const WALLET_B = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

const membership: DealRoomMembership = {
  cloneWallet: WALLET_A,
  activeFrom: T0,
  paidThrough: iso(30 * 24 * HOUR),
};

const briefInput: BuyerBriefInput = {
  id: 'brief-1',
  title: 'Landing page copy, 3 pages',
  serviceClass: 'writing',
  budgetCents: 50_000,
  fundingStatus: 'funded',
  deadline: iso(7 * 24 * HOUR),
  createdAt: T0,
};

describe('deal room pass (mechanism 7)', () => {
  beforeEach(() => clearBidLog());

  it('is priced at $29/month', () => {
    expect(DEAL_ROOM_MONTHLY_CENTS).toBe(2_900);
  });

  it('membership is active inside the paid window only', () => {
    expect(isMemberAt(membership, T0)).toBe(true);
    expect(isMemberAt(membership, iso(31 * 24 * HOUR))).toBe(false);
    expect(isMemberAt(null, T0)).toBe(false);
  });

  it('publicAt is always createdAt + 48h, even if input tries to set it', () => {
    const brief = publishBrief(briefInput);
    expect(brief.publicAt).toBe(iso(48 * HOUR));

    const smuggled = publishBrief({
      ...briefInput,
      id: 'brief-2',
      publicAt: T0, // caller tries to make it public immediately
    } as BuyerBriefInput);
    expect(smuggled.publicAt).toBe(iso(48 * HOUR));
    expect(publicVisibleAt(smuggled)).toBe(iso(48 * HOUR));
    expect(memberVisibleAt(smuggled)).toBe(T0);
  });

  it('a member sees the brief at creation; a non-member does not until +48h', () => {
    const brief = publishBrief(briefInput);
    const member = { cloneWallet: WALLET_A, membership };
    const nonMember = { cloneWallet: WALLET_B, membership: null };
    const anonymous = { cloneWallet: null, membership: null };

    expect(canSeeBrief(brief, member, T0)).toBe(true);
    expect(canSeeBrief(brief, nonMember, T0)).toBe(false);
    expect(canSeeBrief(brief, anonymous, T0)).toBe(false);
    expect(canSeeBrief(brief, nonMember, iso(47 * HOUR))).toBe(false);
    expect(canSeeBrief(brief, nonMember, iso(48 * HOUR))).toBe(true);
    // A membership for someone else's wallet does not count.
    expect(
      canSeeBrief(brief, { cloneWallet: WALLET_B, membership }, T0),
    ).toBe(false);
  });

  it('rejects a brief with an email in the title, and phone-shaped strings anywhere', () => {
    expect(() =>
      publishBrief({ ...briefInput, title: 'Reach the buyer at buyer@example.com' }),
    ).toThrow(/buyer_contact_details_forbidden/);
    expect(validateBrief({ ...briefInput, title: 'Call 918-555-1234 for details' }).ok).toBe(
      false,
    );
    expect(validateBrief(briefInput).ok).toBe(true);
  });

  it('bid log: members can bid at creation, non-members cannot bid before publicAt', () => {
    const brief = publishBrief(briefInput);

    const early = submitBid(brief, WALLET_B, 40_000, T0);
    expect(early.ok).toBe(false);
    expect(bidLog).toHaveLength(0);

    const memberBid = submitBid(brief, WALLET_A, 45_000, T0, membership);
    expect(memberBid.ok).toBe(true);
    expect(bidLog).toHaveLength(1);
    expect(bidLog[0]).toEqual({
      briefId: 'brief-1',
      cloneWallet: WALLET_A,
      amountCents: 45_000,
      at: T0,
    });

    const publicBid = submitBid(brief, WALLET_B, 40_000, iso(48 * HOUR));
    expect(publicBid.ok).toBe(true);
    expect(bidLog).toHaveLength(2);
  });
});

describe('managed deal desk (mechanism 11)', () => {
  beforeEach(() => clearDeskAttributions());

  const found: DeskOpportunity = {
    id: 'opp-1',
    cloneWallet: WALLET_A,
    source: 'desk',
    stage: 'FOUND',
  };

  it('is priced at $19/month plus 5% success', () => {
    expect(DEAL_DESK_MONTHLY_CENTS).toBe(1_900);
    expect(SUCCESS_FEE_PCT).toBe(5);
  });

  it('blocks a recommendation before screening', () => {
    const blocked = recordRecommendation(found, 'bid', T0);
    expect(blocked.ok).toBe(false);

    // Even a direct stage jump to RECOMMENDED is refused with no verdict.
    const jump = transitionDeskOpportunity(found, 'RECOMMENDED');
    expect(jump.ok).toBe(false);

    // After screening (oracle verdict recorded), the recommendation lands.
    const screened = recordScreening(found, 'oracle:clean', T0);
    expect(screened.ok).toBe(true);
    if (!screened.ok) throw new Error('unreachable');
    expect(screened.opportunity.stage).toBe('SCREENED');
    expect(screened.opportunity.oracleVerdict).toBe('oracle:clean');

    const recommended = recordRecommendation(screened.opportunity, 'bid', iso(HOUR));
    expect(recommended.ok).toBe(true);
    if (!recommended.ok) throw new Error('unreachable');
    expect(recommended.opportunity.stage).toBe('RECOMMENDED');
    expect(recommended.opportunity.recommendation).toBe('bid');
    expect(recommended.opportunity.decidedAt).toBe(iso(HOUR));
  });

  it('validates stage transitions and terminals', () => {
    expect(transitionDeskOpportunity(found, 'WON').ok).toBe(false);
    expect(transitionDeskOpportunity(found, 'PASSED').ok).toBe(true);
    const won: DeskOpportunity = { ...found, stage: 'WON' };
    expect(transitionDeskOpportunity(won, 'LOST').ok).toBe(false);
  });

  it('success fee is 5% of net only for desk-sourced work with prior attribution', () => {
    attributeDeskJob('job-1', T0);
    const fee = successFeeFor({ jobRef: 'job-1', grossCents: 100_000, refundedCents: 10_000 }, 'desk');
    expect(fee.ok).toBe(true);
    if (!fee.ok) throw new Error('unreachable');
    expect(fee.netCents).toBe(90_000);
    expect(fee.feeCents).toBe(4_500); // 5% of $900 net
  });

  it('success fee is refused without a prior attribution record', () => {
    const fee = successFeeFor({ jobRef: 'job-never-attributed', grossCents: 100_000, refundedCents: 0 }, 'desk');
    expect(fee.ok).toBe(false);
    if (fee.ok) throw new Error('unreachable');
    expect(fee.reason).toBe('missing_desk_attribution');
  });

  it('success fee is 0 for clone-sourced work, no attribution needed', () => {
    const fee = successFeeFor({ jobRef: 'job-clone', grossCents: 100_000, refundedCents: 0 }, 'clone');
    expect(fee.ok).toBe(true);
    if (!fee.ok) throw new Error('unreachable');
    expect(fee.feeCents).toBe(0);
  });
});

describe('featured placement (mechanism 12)', () => {
  const placement = (wallet: string, startsAt: string, tx: string): FeaturedPlacement =>
    createFeaturedPlacement({ cloneWallet: wallet, startsAt, paymentTxHash: tx });

  it('a block is 6000 cents and runs 28 days', () => {
    expect(BLOCK_CENTS).toBe(6_000);
    expect(MAX_FEATURED).toBe(3);
    const p = placement(WALLET_A, T0, '0xtx1');
    expect(p.expiresAt).toBe(iso(28 * 24 * HOUR));
  });

  it('refuses a 4th simultaneous placement', () => {
    let placements: FeaturedPlacement[] = [];
    for (const [i, w] of ['0x01', '0x02', '0x03'].entries()) {
      const r = placeFeatured(placements, placement(w, T0, `0xtx${i}`));
      expect(r.ok).toBe(true);
      if (!r.ok) throw new Error('unreachable');
      placements = r.placements;
    }
    expect(placements).toHaveLength(3);

    const fourth = placeFeatured(placements, placement('0x04', iso(HOUR), '0xtx4'));
    expect(fourth.ok).toBe(false);
    if (fourth.ok) throw new Error('unreachable');
    expect(fourth.reason).toBe('featured_capacity_full');

    // A block starting after the others expire is not simultaneous.
    const later = placeFeatured(placements, placement('0x04', iso(29 * 24 * HOUR), '0xtx5'));
    expect(later.ok).toBe(true);
  });

  it('refuses an overlapping duplicate for the same clone', () => {
    const first = placeFeatured([], placement(WALLET_A, T0, '0xtx1'));
    expect(first.ok).toBe(true);
    if (!first.ok) throw new Error('unreachable');
    const dup = placeFeatured(first.placements, placement(WALLET_A, iso(24 * HOUR), '0xtx2'));
    expect(dup.ok).toBe(false);
    if (dup.ok) throw new Error('unreachable');
    expect(dup.reason).toBe('duplicate_featured_clone');
  });

  it('rail entries all carry the Paid placement label and organic order is identical', () => {
    const organicOrder = ['0xorganic1', '0xorganic2', '0xorganic3'];
    const before = [...organicOrder];
    const placements = [
      placement(WALLET_A, T0, '0xtx1'),
      placement(WALLET_B, iso(HOUR), '0xtx2'),
      placement('0xexpired', iso(-30 * 24 * HOUR), '0xtx3'), // already expired at T0
    ];

    const rail = renderFeaturedRail(placements, organicOrder, iso(2 * HOUR));
    expect(rail.featured).toHaveLength(2);
    for (const entry of rail.featured) {
      expect(entry.label).toBe('Paid placement');
    }
    expect(rail.featured.map((e) => e.cloneWallet)).toEqual([WALLET_A, WALLET_B]);

    // Organic ordering is untouched: same values, same array identity.
    expect(rail.organic).toEqual(before);
    expect(rail.organic).toBe(organicOrder);
    expect(organicOrder).toEqual(before);
  });
});
