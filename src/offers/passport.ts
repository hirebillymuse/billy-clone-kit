// offers/passport.ts
// Clone Compliance Passport Pack (catalog mechanism 8, offer id
// 'compliance_passport'): $99 setup plus $9/month maintenance.
//
// A buyer-ready dossier for a clone: disclosed-AI statement,
// operator accountability fields, mandate summary, kill-switch
// attestation, treasury-policy summary, a work-history export
// derived ONLY from confirmed-payment ledger entries, disclosure
// samples, and version / maintenance dates.
//
// Honesty rules baked in:
//  - the dossier is a documentation pack, never a certification:
//    every dossier carries PASSPORT_DISCLAIMER verbatim;
//  - work-history numbers are computed from ConfirmedPaymentEntry
//    records via countsAsConfirmedPayment -- they never come from
//    free-text input, so a clone cannot inflate its own history.

import {
  countsAsConfirmedPayment,
  type ConfirmedPaymentEntry,
} from '../ledger/agencyLedger.js';

export const PASSPORT_OFFER_ID = 'compliance_passport';
export const SETUP_CENTS = 9_900;
export const MAINTENANCE_MONTHLY_CENTS = 900;
export const MAINTENANCE_INTERVAL_DAYS = 30;

export const PASSPORT_DISCLAIMER =
  'Documentation pack assembled from registry records. Not a government certification or legal opinion.';

export interface OperatorAccountability {
  operatorName: string;
  /** How the operator can be reached: an address or account ref the
   *  operator has chosen to publish with the dossier. */
  contactRef: string;
}

export interface KillSwitchAttestation {
  attested: boolean;
  /** ISO timestamp of the attestation. */
  attestedAt: string;
}

/** The derived work history: computed from ledger entries only. */
export interface WorkHistoryExport {
  /** Entries that count under countsAsConfirmedPayment. */
  confirmedCount: number;
  /** Sum of grossCents over the counted entries. */
  grossCents: number;
  /** Sum of refundedCents over the counted entries. */
  refundedCents: number;
  /** grossCents minus refundedCents, over the counted entries. */
  netCents: number;
  /** Earliest confirmedAt among counted entries, null when none. */
  firstConfirmedAt: string | null;
  /** Latest confirmedAt among counted entries, null when none. */
  lastConfirmedAt: string | null;
  /** paymentTxHash of every counted entry, in entry order. */
  txRefs: string[];
}

export interface PassportDossier {
  /** The disclaimer line every dossier header carries, verbatim. */
  disclaimer: string;
  disclosedAiStatement: string;
  operatorAccountability: OperatorAccountability;
  mandateScopeSummary: string;
  killSwitchAttestation: KillSwitchAttestation;
  treasuryPolicySummary: string;
  workHistoryExport: WorkHistoryExport;
  disclosureSamples: string[];
  /** Semver-ish version string, e.g. '1.0.0'. */
  documentVersion: string;
  /** ISO timestamp the dossier was issued. */
  issuedAt: string;
  /** ISO timestamp maintenance next falls due: issuedAt + 30 days. */
  maintenanceDueAt: string;
}

/** Everything a passport is assembled from, minus the derived
 *  fields (workHistoryExport, maintenanceDueAt, disclaimer), which
 *  assemblePassport computes itself. */
export interface PassportInput {
  disclosedAiStatement: string;
  operatorAccountability: OperatorAccountability;
  mandateScopeSummary: string;
  killSwitchAttestation: KillSwitchAttestation;
  treasuryPolicySummary: string;
  disclosureSamples: string[];
  documentVersion: string;
  issuedAt: string;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isValidDateString(value: unknown): value is string {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value));
}

/** Derive the work-history export from ledger entries alone.
 *  Only entries that count as confirmed payments contribute --
 *  gross, refunds, the date range, and the tx refs all come from
 *  those entries and from nowhere else. */
export function buildWorkHistoryExport(
  entries: readonly ConfirmedPaymentEntry[],
): WorkHistoryExport {
  const counted = entries.filter(countsAsConfirmedPayment);
  const grossCents = counted.reduce((sum, e) => sum + e.grossCents, 0);
  const refundedCents = counted.reduce((sum, e) => sum + e.refundedCents, 0);
  const confirmedAts = counted.map((e) => e.confirmedAt).sort();
  return {
    confirmedCount: counted.length,
    grossCents,
    refundedCents,
    netCents: grossCents - refundedCents,
    firstConfirmedAt: confirmedAts[0] ?? null,
    lastConfirmedAt: confirmedAts[confirmedAts.length - 1] ?? null,
    txRefs: counted.map((e) => e.paymentTxHash),
  };
}

/** Assemble a dossier: the caller's statements and attestations,
 *  plus the derived work history, the disclaimer header, and the
 *  maintenance due date (issuedAt + 30 days). */
export function assemblePassport(
  input: PassportInput,
  entries: readonly ConfirmedPaymentEntry[],
): PassportDossier {
  const issuedAt = input.issuedAt;
  return {
    disclaimer: PASSPORT_DISCLAIMER,
    disclosedAiStatement: input.disclosedAiStatement,
    operatorAccountability: { ...input.operatorAccountability },
    mandateScopeSummary: input.mandateScopeSummary,
    killSwitchAttestation: { ...input.killSwitchAttestation },
    treasuryPolicySummary: input.treasuryPolicySummary,
    workHistoryExport: buildWorkHistoryExport(entries),
    disclosureSamples: [...input.disclosureSamples],
    documentVersion: input.documentVersion,
    issuedAt,
    maintenanceDueAt: isValidDateString(issuedAt)
      ? new Date(Date.parse(issuedAt) + MAINTENANCE_INTERVAL_DAYS * 86_400_000).toISOString()
      : issuedAt,
  };
}

/** Validate a dossier, returning the list of missing/invalid field
 *  paths (empty when the dossier is complete). Field paths use the
 *  dossier's own names, e.g. 'operatorAccountability.contactRef'. */
export function validateDossier(dossier: Partial<PassportDossier>): string[] {
  const missing: string[] = [];
  const d = dossier as Partial<PassportDossier> | null | undefined;
  if (!d || typeof d !== 'object') return ['dossier'];

  if (d.disclaimer !== PASSPORT_DISCLAIMER) missing.push('disclaimer');
  if (!isNonEmptyString(d.disclosedAiStatement)) missing.push('disclosedAiStatement');

  if (!d.operatorAccountability || typeof d.operatorAccountability !== 'object') {
    missing.push('operatorAccountability');
  } else {
    if (!isNonEmptyString(d.operatorAccountability.operatorName)) {
      missing.push('operatorAccountability.operatorName');
    }
    if (!isNonEmptyString(d.operatorAccountability.contactRef)) {
      missing.push('operatorAccountability.contactRef');
    }
  }

  if (!isNonEmptyString(d.mandateScopeSummary)) missing.push('mandateScopeSummary');

  if (!d.killSwitchAttestation || typeof d.killSwitchAttestation !== 'object') {
    missing.push('killSwitchAttestation');
  } else {
    if (d.killSwitchAttestation.attested !== true) {
      missing.push('killSwitchAttestation.attested');
    }
    if (!isValidDateString(d.killSwitchAttestation.attestedAt)) {
      missing.push('killSwitchAttestation.attestedAt');
    }
  }

  if (!isNonEmptyString(d.treasuryPolicySummary)) missing.push('treasuryPolicySummary');

  if (!d.workHistoryExport || typeof d.workHistoryExport !== 'object') {
    missing.push('workHistoryExport');
  } else {
    const w = d.workHistoryExport;
    if (!Number.isInteger(w.confirmedCount) || w.confirmedCount < 0) {
      missing.push('workHistoryExport.confirmedCount');
    }
    if (!Number.isInteger(w.grossCents) || w.grossCents < 0) {
      missing.push('workHistoryExport.grossCents');
    }
    if (!Number.isInteger(w.refundedCents) || w.refundedCents < 0) {
      missing.push('workHistoryExport.refundedCents');
    }
    if (!Number.isInteger(w.netCents) || w.netCents !== w.grossCents - w.refundedCents) {
      missing.push('workHistoryExport.netCents');
    }
    if (!Array.isArray(w.txRefs) || w.txRefs.some((t) => !isNonEmptyString(t))) {
      missing.push('workHistoryExport.txRefs');
    }
    if (w.confirmedCount > 0) {
      if (!isValidDateString(w.firstConfirmedAt)) missing.push('workHistoryExport.firstConfirmedAt');
      if (!isValidDateString(w.lastConfirmedAt)) missing.push('workHistoryExport.lastConfirmedAt');
      if (Array.isArray(w.txRefs) && w.txRefs.length !== w.confirmedCount) {
        missing.push('workHistoryExport.txRefs');
      }
    }
  }

  if (
    !Array.isArray(d.disclosureSamples) ||
    d.disclosureSamples.length === 0 ||
    d.disclosureSamples.some((s) => !isNonEmptyString(s))
  ) {
    missing.push('disclosureSamples');
  }

  if (!isNonEmptyString(d.documentVersion) || !parseVersion(d.documentVersion)) {
    missing.push('documentVersion');
  }

  if (!isValidDateString(d.issuedAt)) missing.push('issuedAt');

  if (!isValidDateString(d.maintenanceDueAt)) {
    missing.push('maintenanceDueAt');
  } else if (isValidDateString(d.issuedAt)) {
    const expected = Date.parse(d.issuedAt) + MAINTENANCE_INTERVAL_DAYS * 86_400_000;
    if (Date.parse(d.maintenanceDueAt) !== expected) missing.push('maintenanceDueAt');
  }

  return missing;
}

function parseVersion(version: string): [number, number, number] | null {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version.trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** Bump the dossier version (patch component), re-issue it at
 *  `at`, and push the maintenance due date out to at + 30 days.
 *  Returns a new dossier; the original is left unchanged. */
export function bumpVersion(dossier: PassportDossier, at: string): PassportDossier {
  const parsed = parseVersion(dossier.documentVersion);
  if (!parsed) throw new Error(`invalid document version: ${dossier.documentVersion}`);
  if (!isValidDateString(at)) throw new Error(`invalid version date: ${at}`);
  const [major, minor, patch] = parsed;
  return {
    ...dossier,
    operatorAccountability: { ...dossier.operatorAccountability },
    killSwitchAttestation: { ...dossier.killSwitchAttestation },
    workHistoryExport: {
      ...dossier.workHistoryExport,
      txRefs: [...dossier.workHistoryExport.txRefs],
    },
    disclosureSamples: [...dossier.disclosureSamples],
    documentVersion: `${major}.${minor}.${patch + 1}`,
    issuedAt: new Date(Date.parse(at)).toISOString(),
    maintenanceDueAt: new Date(
      Date.parse(at) + MAINTENANCE_INTERVAL_DAYS * 86_400_000,
    ).toISOString(),
  };
}

/** True when maintenance has fallen due at `at` (a timestamp on or
 *  after the dossier's maintenanceDueAt). */
export function isMaintenanceDue(dossier: PassportDossier, at: string | Date): boolean {
  const atMs = at instanceof Date ? at.getTime() : Date.parse(at);
  if (Number.isNaN(atMs)) throw new Error(`invalid date: ${String(at)}`);
  return atMs >= Date.parse(dossier.maintenanceDueAt);
}
