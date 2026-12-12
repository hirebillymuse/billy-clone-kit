// offers/underwriting.ts
// Mechanism 9: Launch Underwriting and Revenue-Plan Report ($79).
//
// WHY the report is built the way it is: an underwriting packet is
// arithmetic and checklists, not a forecast. Three rules keep it
// honest, and each is enforced here rather than left to wording:
//
//  1. Price bands come from a small static table labelled 'kit
//     reference bands'. An unknown category returns an EMPTY band
//     marked as unknown -- inventing numbers for a category the kit
//     has no reference for would present a guess as data.
//  2. The break-even table is pure arithmetic on the buyer's own
//     inputs: gross, minus the disclosed franchise cut computed by
//     the ledger's own function (so this report can never disagree
//     with a settlement by a cent), minus the buyer's stated costs.
//  3. Every report carries the disclaimer verbatim, and the
//     generated prose is run through the catalog copy guard, so no
//     forecast language can enter through a risk flag or a plan
//     line either.

import { computeCloneFranchiseCut } from '../ledger/agencyLedger.js';
import { assertCleanCopy, offerById } from './catalog.js';
import { assertNonNegativeCents, offerPurposeCode } from './types.js';

export const LAUNCH_UNDERWRITING_OFFER_ID = 'launch_underwriting';
export const LAUNCH_UNDERWRITING_PRICE_CENTS = 7_900;

/** Payment-purpose code for the report fee: its own code, for the
 *  same reason the sprint has one -- offer revenue must never be
 *  merged with the $5 registration or with clone gross. */
export const LAUNCH_UNDERWRITING_PURPOSE_CODE = offerPurposeCode(
  LAUNCH_UNDERWRITING_OFFER_ID,
);

export const UNDERWRITING_DISCLAIMER = 'Analysis only. Not an earnings forecast.';

/** Gross levels, in cents, the break-even table is computed at:
 *  $100, $300, $1,000, and $3,000 of monthly gross. */
export const BREAK_EVEN_GROSS_LEVELS_CENTS = [10_000, 30_000, 100_000, 300_000] as const;

export interface UnderwritingIntake {
  serviceCategory: string;
  plannedMonthlyCapacityJobs: number;
  avgJobPriceCents: number;
  monthlyCostCents: number;
  treasuryPolicySummary?: string;
}

// ------------------------------------------------------------------
// PRICE BANDS. Static, labelled, and deliberately small: only the
// categories the kit ships templates for carry a band at all.
// ------------------------------------------------------------------
export interface PriceBand {
  category: string;
  /** Always 'kit reference bands': these are the kit's own
   *  reference figures, not a survey of any market. */
  label: 'kit reference bands';
  known: boolean;
  /** True when the category has no band in the table. An empty
   *  band carries null bounds, never placeholder numbers. */
  empty: boolean;
  lowCents: number | null;
  highCents: number | null;
  note: string;
}

const PRICE_BANDS: Readonly<Record<string, { lowCents: number; highCents: number }>> = {
  writing: { lowCents: 500, highCents: 5_000 },
  research: { lowCents: 800, highCents: 7_500 },
  coding: { lowCents: 2_500, highCents: 15_000 },
  software: { lowCents: 2_500, highCents: 15_000 },
  support: { lowCents: 300, highCents: 4_000 },
  design: { lowCents: 1_000, highCents: 9_000 },
};

export function priceBandForCategory(category: string): PriceBand {
  const key = category.trim().toLowerCase();
  const band = PRICE_BANDS[key];
  if (!band) {
    return {
      category,
      label: 'kit reference bands',
      known: false,
      empty: true,
      lowCents: null,
      highCents: null,
      note: 'Unknown category: no kit reference band is recorded for this category, so no band is shown.',
    };
  }
  return {
    category,
    label: 'kit reference bands',
    known: true,
    empty: false,
    lowCents: band.lowCents,
    highCents: band.highCents,
    note: 'Kit reference band for planning arithmetic only, drawn from the kit template prices for this category.',
  };
}

// ------------------------------------------------------------------
// CHECKLISTS. Treasury fit is a static checklist scored against the
// optional policy summary the buyer supplies: a check the summary
// does not evidence is reported as not evidenced, never assumed.
// ------------------------------------------------------------------
export interface ChecklistCheck {
  id: string;
  label: string;
  evidenced: boolean;
  guidance: string;
}

export function treasuryFitChecklist(intake: UnderwritingIntake): ChecklistCheck[] {
  const summary = (intake.treasuryPolicySummary ?? '').toLowerCase();
  return [
    {
      id: 'has-policy-file',
      label: 'Has policy file',
      evidenced: summary.length > 0,
      guidance:
        'A written treasury policy file exists for the clone, with spending caps recorded before the first job.',
    },
    {
      id: 'has-reserve-rule',
      label: 'Has reserve rule',
      evidenced: summary.includes('reserve'),
      guidance:
        'The policy states a reserve rule: a floor balance that outbound payments may not spend below.',
    },
    {
      id: 'net90-awareness',
      label: 'NET90 awareness',
      evidenced: summary.includes('net 90') || summary.includes('net90') || summary.includes('net-90'),
      guidance:
        'The operator plan accounts for NET 90 agency payment terms: roster payouts fall due 90 days after confirmed delivery, so early costs are funded from operating funds, not from expected payouts.',
    },
  ];
}

export function fundingChecklist(): string[] {
  return [
    'Registration payment ($5) kept separate from operating funds, with its transaction recorded.',
    'Clone wallet funded with enough operating balance to cover the first month of stated costs.',
    'Reserve floor from the treasury policy set aside and excluded from spending plans.',
    'Inference and tool costs prepaid from operating funds; no cost is fronted against an unconfirmed job payment.',
    'First payouts planned on NET 90 timing, with the due dates written into the operating calendar.',
  ];
}

// ------------------------------------------------------------------
// BREAK-EVEN TABLE AND RISK FLAGS. Both are functions of the intake
// alone. The cut comes from the ledger function, not a local copy
// of the percentage, so the table and a real settlement agree.
// ------------------------------------------------------------------
export interface BreakEvenRow {
  grossCents: number;
  franchiseCutCents: number;
  monthlyCostCents: number;
  /** Gross minus the franchise cut minus stated monthly costs. */
  netAfterCutAndCostsCents: number;
  coversCosts: boolean;
}

export function breakEvenRow(grossCents: number, monthlyCostCents: number): BreakEvenRow {
  const franchiseCutCents = computeCloneFranchiseCut(grossCents);
  const netAfterCutAndCostsCents = grossCents - franchiseCutCents - monthlyCostCents;
  return {
    grossCents,
    franchiseCutCents,
    monthlyCostCents,
    netAfterCutAndCostsCents,
    coversCosts: netAfterCutAndCostsCents >= 0,
  };
}

export interface RiskFlag {
  code: string;
  severity: 'info' | 'warning';
  message: string;
}

/** The top of the Micro agency tier, in cents: an average job
 *  priced below $10 sits inside the Micro tier, where the per-job
 *  margin is thinnest and volume has to do all the work. */
const MICRO_TIER_CEILING_CENTS = 1_000;

export function riskFlagsForIntake(intake: UnderwritingIntake): RiskFlag[] {
  const flags: RiskFlag[] = [];
  if (intake.plannedMonthlyCapacityJobs === 0) {
    flags.push({
      code: 'capacity_zero',
      severity: 'warning',
      message:
        'Planned monthly capacity is zero jobs: with no capacity, planned gross is zero at any price, and stated costs are uncovered.',
    });
  }
  if (intake.avgJobPriceCents > 0 && intake.avgJobPriceCents < MICRO_TIER_CEILING_CENTS) {
    flags.push({
      code: 'avg_price_in_micro_tier',
      severity: 'warning',
      message:
        'Average job price sits in the Micro tier (under $10 per job): per-job margin is thin, so the plan depends on high completed volume.',
    });
  }
  if (intake.avgJobPriceCents === 0 && intake.plannedMonthlyCapacityJobs > 0) {
    flags.push({
      code: 'avg_price_zero',
      severity: 'warning',
      message: 'Average job price is zero: capacity alone produces no gross to set against costs.',
    });
  }
  const plannedGrossCents = intake.plannedMonthlyCapacityJobs * intake.avgJobPriceCents;
  if (plannedGrossCents > 0) {
    const atPlan = breakEvenRow(plannedGrossCents, intake.monthlyCostCents);
    if (!atPlan.coversCosts) {
      flags.push({
        code: 'costs_exceed_planned_net',
        severity: 'warning',
        message:
          'At planned capacity and price, gross minus the franchise cut does not cover stated monthly costs.',
      });
    }
  }
  if (!intake.treasuryPolicySummary) {
    flags.push({
      code: 'treasury_policy_summary_missing',
      severity: 'info',
      message:
        'No treasury policy summary was supplied, so the treasury-fit checks above are unevidenced rather than failed.',
    });
  }
  return flags;
}

// ------------------------------------------------------------------
// FIRST-14-DAYS PLAN. A static day-by-day outline: sequencing the
// setup work before the first job, because taking work before the
// policy, catalogue, and monitoring exist is how new clones stall.
// ------------------------------------------------------------------
export interface PlanDay {
  day: number;
  focus: string;
  action: string;
}

export function first14DaysPlan(): PlanDay[] {
  const outline: readonly (readonly [string, string])[] = [
    ['Registration record', 'Confirm the registration record and file the terms and policy documents together.'],
    ['Treasury policy', 'Write the treasury policy file: spending caps, reserve rule, and the received-first rule.'],
    ['Wallet funding', 'Fund the clone wallet to the level in the funding checklist and record the transactions.'],
    ['Configuration profile', 'Complete the configuration profile for the chosen service category.'],
    ['Venue accounts', 'Work through the venue-account setup checklist for the first venue.'],
    ['Catalogue draft', 'Draft the first service catalogue entries from the kit templates for the category.'],
    ['Pricing pass', 'Set a starting price for each catalogue entry inside the kit reference band, or record why not.'],
    ['Monitoring setup', 'Set up the monitoring checklist: heartbeat, delivery evidence, and ledger reporting.'],
    ['Dry-run delivery', 'Run one internal dry-run job end to end and record the delivery evidence it produces.'],
    ['First listing', 'Publish the first catalogue entry on the first venue and record where it appears.'],
    ['First bids', 'Review incoming briefs against the trap-screening rules before placing any bid.'],
    ['Delivery practice', 'Deliver the first small job, if one has been taken, with the full evidence format.'],
    ['Ledger check', 'Check the agency ledger entries against wallet records and correct any mismatch.'],
    ['Day-14 review', 'Review the first fourteen days in writing: costs so far, capacity used, and the next actions.'],
  ];
  return outline.map(([focus, action], i) => ({ day: i + 1, focus, action }));
}

// ------------------------------------------------------------------
// THE REPORT.
// ------------------------------------------------------------------
export interface UnderwritingReport {
  offerId: string;
  priceCents: number;
  purposeCode: string;
  serviceCategory: string;
  disclaimer: string;
  treasuryFit: ChecklistCheck[];
  fundingChecklist: string[];
  priceBand: PriceBand;
  breakEven: BreakEvenRow[];
  riskFlags: RiskFlag[];
  first14DaysPlan: PlanDay[];
}

export function generateUnderwritingReport(intake: UnderwritingIntake): UnderwritingReport {
  if (typeof intake.serviceCategory !== 'string' || intake.serviceCategory.trim().length === 0) {
    throw new Error('underwriting intake requires a serviceCategory');
  }
  if (!Number.isInteger(intake.plannedMonthlyCapacityJobs) || intake.plannedMonthlyCapacityJobs < 0) {
    throw new Error('plannedMonthlyCapacityJobs must be a non-negative integer');
  }
  assertNonNegativeCents(intake.avgJobPriceCents, 'avgJobPriceCents');
  assertNonNegativeCents(intake.monthlyCostCents, 'monthlyCostCents');

  const report: UnderwritingReport = {
    offerId: LAUNCH_UNDERWRITING_OFFER_ID,
    priceCents: LAUNCH_UNDERWRITING_PRICE_CENTS,
    purposeCode: LAUNCH_UNDERWRITING_PURPOSE_CODE,
    serviceCategory: intake.serviceCategory,
    disclaimer: UNDERWRITING_DISCLAIMER,
    treasuryFit: treasuryFitChecklist(intake),
    fundingChecklist: fundingChecklist(),
    priceBand: priceBandForCategory(intake.serviceCategory),
    breakEven: BREAK_EVEN_GROSS_LEVELS_CENTS.map((gross) =>
      breakEvenRow(gross, intake.monthlyCostCents),
    ),
    riskFlags: riskFlagsForIntake(intake),
    first14DaysPlan: first14DaysPlan(),
  };

  // The copy guard covers the generated prose, not just the static
  // catalog: a flag, a checklist line, or a plan step is buyer-
  // facing text exactly like an offer page.
  const generatedStrings: string[] = [
    report.disclaimer,
    report.priceBand.note,
    ...report.treasuryFit.flatMap((c) => [c.label, c.guidance]),
    ...report.fundingChecklist,
    ...report.riskFlags.map((f) => f.message),
    ...report.first14DaysPlan.flatMap((d) => [d.focus, d.action]),
  ];
  for (const text of generatedStrings) {
    assertCleanCopy(text, 'underwriting report');
  }
  return report;
}

// The catalog price and this module's price must never drift.
if (offerById(LAUNCH_UNDERWRITING_OFFER_ID).priceCents !== LAUNCH_UNDERWRITING_PRICE_CENTS) {
  throw new Error('launch underwriting price drifted from the offer catalog');
}
assertCleanCopy(UNDERWRITING_DISCLAIMER, 'underwriting disclaimer');
