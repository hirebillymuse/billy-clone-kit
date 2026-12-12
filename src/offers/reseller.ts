// offers/reseller.ts
// SOLUTIONS PARTNER RESELLER LICENSE (mechanism 17; catalog id
// 'reseller_license'): consultants and small agencies license the
// right to sell Billy clone deployment services to their clients --
// partner packet, co-branded proposal materials, partner listing.
//
// Money terms (fixed in offers/catalog.ts and
// beacons/registry.json; do not change here):
//  - $299 license fee per partner (LICENSE_FEE_CENTS).
//  - Billy receives 20% of partner deployment service fees
//    (FEE_SHARE_PCT), computed on the fees the partner reports.
//
// Partner limits, from the catalog copy and enforced below where
// code can reach: partners may not represent themselves as Billy,
// may not alter the franchise terms, and may not put earnings-
// guarantee language in partner materials. checkPartnerMaterials
// is the claim check for the last three; the license record itself
// requires an explicit acknowledgement of the partner terms (with
// the terms version) before a license can issue.

import {
  ACTIVATION_AMOUNT_USD,
  CLONE_FRANCHISE_CUT_PCT,
} from '../activation/constants.js';
import { assertCleanCopy } from './catalog.js';
import { assertNonNegativeCents, pctOfCents } from './types.js';

export const RESELLER_OFFER_ID = 'reseller_license';

/** License fee: $299 per partner, one time. */
export const LICENSE_FEE_CENTS = 29_900;

/** Billy's share of partner deployment service fees: 20%. */
export const FEE_SHARE_PCT = 20;

// ------------------------------------------------------------------
// LICENSE RECORD. A license issues only against an explicit
// acknowledgement of the partner terms: the boolean ack AND the
// version string of the terms acknowledged are both required, so a
// later terms change can never silently bind a partner who agreed
// to an earlier text (and a partner who never acknowledged cannot
// be licensed at all).
// ------------------------------------------------------------------

export type PartnerLicenseState = 'ACTIVE' | 'SUSPENDED' | 'TERMINATED';

export interface PartnerLicense {
  partnerId: string;
  firmName: string;
  /** ISO timestamp the license was issued. */
  licensedAt: string;
  state: PartnerLicenseState;
  /** The partner-terms version the partner acknowledged at issue. */
  termsVersion: string;
}

export interface IssueLicenseInput {
  partnerId: string;
  firmName: string;
  licensedAt: string;
  /** Must be exactly true: the partner acknowledged the terms. */
  termsAcknowledged: boolean;
  /** Version string of the partner terms acknowledged. Required. */
  termsVersion: string;
}

export function issueLicense(input: IssueLicenseInput): PartnerLicense {
  if (!input.partnerId) throw new Error('partnerId is required');
  if (!input.firmName) throw new Error('firmName is required');
  if (input.termsAcknowledged !== true) {
    throw new Error('partner terms acknowledgement is required to issue a license');
  }
  if (!input.termsVersion) {
    throw new Error('partner terms version is required to issue a license');
  }
  return {
    partnerId: input.partnerId,
    firmName: input.firmName,
    licensedAt: input.licensedAt,
    state: 'ACTIVE',
    termsVersion: input.termsVersion,
  };
}

/** Move a license between states. Returns a new record; the input
 *  is not mutated. TERMINATED is terminal. */
export function setLicenseState(
  license: PartnerLicense,
  next: PartnerLicenseState,
): PartnerLicense {
  if (license.state === 'TERMINATED') {
    throw new Error('a TERMINATED license cannot change state');
  }
  return { ...license, state: next };
}

// ------------------------------------------------------------------
// FEE REPORTING. The partner reports the deployment service fees it
// charged its clients; Billy's share is 20% of the reported total.
// The share on the TOTAL (pctOfCents of the summed fees) is the
// authoritative figure; per-report shares are floored individually
// for line-item display and can differ from the total share by a
// cent or two of flooring.
//
// Reports against a non-ACTIVE license are refused outright: a
// suspended or terminated partner has no live license to report
// under, and accepting the report would imply otherwise.
// ------------------------------------------------------------------

export interface DeploymentFeeReport {
  clientRef: string;
  deploymentFeeCents: number;
  /** ISO timestamp of the fee / report. */
  at: string;
}

export interface DeploymentFeeReportResult {
  totalReportedCents: number;
  /** 20% of totalReportedCents, floored -- the authoritative share. */
  billyShareCents: number;
  perReport: {
    clientRef: string;
    deploymentFeeCents: number;
    at: string;
    /** 20% of this report's fee, floored individually. */
    billyShareCents: number;
  }[];
}

export function reportDeploymentFees(
  license: PartnerLicense,
  reports: readonly DeploymentFeeReport[],
): DeploymentFeeReportResult {
  if (license.state !== 'ACTIVE') {
    throw new Error(
      `fee report refused: license for partner ${license.partnerId} is ${license.state}, not ACTIVE`,
    );
  }
  let totalReportedCents = 0;
  const perReport = reports.map((r) => {
    if (!r.clientRef) throw new Error('clientRef is required on a deployment fee report');
    assertNonNegativeCents(r.deploymentFeeCents, 'deploymentFeeCents');
    totalReportedCents += r.deploymentFeeCents;
    return {
      clientRef: r.clientRef,
      deploymentFeeCents: r.deploymentFeeCents,
      at: r.at,
      billyShareCents: pctOfCents(r.deploymentFeeCents, FEE_SHARE_PCT),
    };
  });
  return {
    totalReportedCents,
    billyShareCents: pctOfCents(totalReportedCents, FEE_SHARE_PCT),
    perReport,
  };
}

// ------------------------------------------------------------------
// PARTNER-MATERIALS CLAIM CHECK. Scans partner-facing text and
// returns violation strings (empty = clean). Three families:
//
//  1. Earnings-guarantee language -- delegated to the catalog copy
//     guard (assertCleanCopy); its throw is caught and converted
//     into a violation rather than propagated, so one scan reports
//     every problem at once.
//  2. Impersonation -- text claiming the partner IS Billy or speaks
//     as Billy's official office. Simple substring patterns on the
//     lowercased text: 'official billy', 'we are billy',
//     'billy muse headquarters'.
//  3. Altered franchise terms -- the binding terms are a flat
//     CLONE_FRANCHISE_CUT_PCT (10) percent of everything and an
//     ACTIVATION_AMOUNT_USD ($5) registration. Two simple regex
//     families flag deviations:
//       - '(\d+)% of everything' where the number is not 10;
//       - 'registration' within 40 chars before a $ amount, or a
//         $ amount directly before 'registration', where the amount
//         is not 5.
//     A correct restatement of the real terms passes both.
// ------------------------------------------------------------------

const IMPERSONATION_PATTERNS: readonly string[] = [
  'official billy',
  'we are billy',
  'billy muse headquarters',
];

export interface PartnerMaterialsCheck {
  ok: boolean;
  violations: string[];
}

export function checkPartnerMaterials(text: string): PartnerMaterialsCheck {
  const violations: string[] = [];
  const lower = text.toLowerCase();

  try {
    assertCleanCopy(text, 'partner materials');
  } catch {
    violations.push('earnings_guarantee_language');
  }

  for (const pattern of IMPERSONATION_PATTERNS) {
    if (lower.includes(pattern)) {
      violations.push(`impersonation_claim: "${pattern}"`);
    }
  }

  for (const match of lower.matchAll(/(\d+(?:\.\d+)?)\s*%\s*of everything/g)) {
    if (Number(match[1]) !== CLONE_FRANCHISE_CUT_PCT) {
      violations.push(
        `altered_franchise_cut: "${match[0]}" (franchise terms are ${CLONE_FRANCHISE_CUT_PCT}% of everything)`,
      );
    }
  }

  const registrationAmounts: number[] = [
    ...lower.matchAll(/registration[^$.]{0,40}\$\s*(\d+(?:\.\d+)?)/g),
    ...lower.matchAll(/\$\s*(\d+(?:\.\d+)?)\s*(?:usdc\s*)?registration/g),
  ].map((m) => Number(m[1]));
  for (const amount of registrationAmounts) {
    if (amount !== ACTIVATION_AMOUNT_USD) {
      violations.push(
        `altered_registration_fee: "$${amount}" (registration is $${ACTIVATION_AMOUNT_USD})`,
      );
    }
  }

  return { ok: violations.length === 0, violations };
}
