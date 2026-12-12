// offers/launchSprint.ts
// Mechanism 1: Done-for-You Launch Sprint ($249, one time).
//
// WHY this module exists as code, not just a sales page: the sprint
// sells implementation work on a clone the OPERATOR owns and keys
// the OPERATOR holds. Two money confusions would be expensive if
// they ever happened, so both are prevented here by construction
// rather than by policy prose:
//
//  1. The sprint fee is Billy's OWN service revenue. It is not
//     revenue a clone generated, so the 10% clone franchise cut
//     (ledger/agencyLedger.ts) must never be computed on it. The
//     ServiceRevenueEntry kind tag below is the separator, and the
//     clone-gross classifier rejects that kind outright.
//  2. The sprint fee is not the $5 franchise registration. It uses
//     its own payment-purpose code (offers/types.ts), so a ledger
//     view can never merge the two payments into one line.
//
// The configuration profile template is the third guard: it is
// built from an allowlist of keys, so no activation-gate field
// (no wallet destination, no cut percentage) can leak into a
// document whose whole job is the clone's own operating setup.

import { CLONE_FRANCHISE_CUT_PCT } from '../activation/constants.js';
import type { ConfirmedPaymentEntry } from '../ledger/agencyLedger.js';
import { assertCleanCopy, offerById } from './catalog.js';
import { assertPositiveCents, offerPurposeCode } from './types.js';

export const LAUNCH_SPRINT_OFFER_ID = 'launch_sprint';
export const LAUNCH_SPRINT_PRICE_CENTS = 24_900;

/** Payment-purpose code for the sprint fee. Distinct from the $5
 *  registration on purpose: registration activates the franchise,
 *  this code pays for implementation work, and mixing the two in
 *  one ledger bucket would misstate both. */
export const LAUNCH_SPRINT_PURPOSE_CODE = offerPurposeCode(LAUNCH_SPRINT_OFFER_ID);

// ------------------------------------------------------------------
// SERVICE REVENUE: BILLY'S OWN FEES, NEVER CLONE GROSS.
// The franchise cut applies to revenue a CLONE generates. A sprint
// fee is revenue BILLY generates by doing implementation work for a
// clone operator. Skimming 10% of it as if the clone had earned it
// would double-count the same dollars and misstate the clone's
// credential record, so the classification is enforced in code.
// ------------------------------------------------------------------
export interface ServiceRevenueEntry {
  kind: 'billy-service-revenue';
  offerId: string;
  /** The clone whose operator bought the service. Recorded for
   *  attribution only -- attribution is not ownership of the fee. */
  cloneWallet: string;
  amountCents: number;
  paymentTxHash: string;
  /** ISO timestamp of the confirmation read. */
  confirmedAt: string;
}

export function isServiceRevenueEntry(record: unknown): record is ServiceRevenueEntry {
  return (
    typeof record === 'object' &&
    record !== null &&
    (record as { kind?: unknown }).kind === 'billy-service-revenue'
  );
}

/** Validate and record one service-revenue entry. Returns a copy so
 *  a caller mutating its own object cannot rewrite the record. */
export function recordServiceRevenue(entry: ServiceRevenueEntry): ServiceRevenueEntry {
  if (!isServiceRevenueEntry(entry)) {
    throw new Error('service revenue entry must carry kind billy-service-revenue');
  }
  if (entry.offerId !== LAUNCH_SPRINT_OFFER_ID) {
    throw new Error(`service revenue offerId must be ${LAUNCH_SPRINT_OFFER_ID}`);
  }
  if (typeof entry.cloneWallet !== 'string' || entry.cloneWallet.length === 0) {
    throw new Error('service revenue entry requires a cloneWallet');
  }
  assertPositiveCents(entry.amountCents, 'service revenue amountCents');
  if (entry.amountCents !== LAUNCH_SPRINT_PRICE_CENTS) {
    throw new Error(
      `launch sprint service revenue must be exactly ${LAUNCH_SPRINT_PRICE_CENTS} cents`,
    );
  }
  if (typeof entry.paymentTxHash !== 'string' || entry.paymentTxHash.length === 0) {
    throw new Error('service revenue entry requires a paymentTxHash');
  }
  if (Number.isNaN(Date.parse(entry.confirmedAt))) {
    throw new Error('service revenue entry requires a valid confirmedAt timestamp');
  }
  return { ...entry };
}

function isConfirmedPaymentShaped(record: unknown): record is ConfirmedPaymentEntry {
  if (typeof record !== 'object' || record === null) return false;
  const r = record as Record<string, unknown>;
  return (
    typeof r.jobRef === 'string' &&
    typeof r.grossCents === 'number' &&
    (r.deliveryGateResult === 'PASS' || r.deliveryGateResult === 'FAIL')
  );
}

/** True only for records the franchise cut may be computed on:
 *  confirmed payments for work a clone itself delivered. Service
 *  revenue is Billy's own fee income, so it is never skimmable. */
export function isSkimmableCloneGross(entry: unknown): boolean {
  if (isServiceRevenueEntry(entry)) return false;
  return isConfirmedPaymentShaped(entry);
}

/** The clone-gross classifier, asserting form: hand it a service-
 *  revenue record and it rejects it, instead of silently letting a
 *  settlement path compute a ${CLONE_FRANCHISE_CUT_PCT}% cut on
 *  Billy's own fee. */
export function assertCloneGrossEntry(record: unknown): ConfirmedPaymentEntry {
  if (isServiceRevenueEntry(record)) {
    throw new Error(
      'billy-service-revenue is never clone gross: the franchise cut does not apply to service fees',
    );
  }
  if (!isConfirmedPaymentShaped(record)) {
    throw new Error('record is not a confirmed-payment entry, so it is not clone gross');
  }
  return record;
}

// ------------------------------------------------------------------
// ONBOARDING CHECKLIST. The seven deliverables are the fixed scope
// from the catalog copy -- a buyer reading the offer page and an
// operator running this checklist must be looking at the same list,
// which is why the ids below mirror the catalog wording.
// ------------------------------------------------------------------
export interface ChecklistItem {
  id: string;
  title: string;
  description: string;
  /** Category-specific draft items, present on the catalogue item. */
  subItems?: string[];
}

export const LAUNCH_SPRINT_DELIVERABLE_IDS = [
  'launch-room',
  'wallet-policy-review',
  'configuration-profile',
  'venue-account-setup',
  'service-catalogue-draft',
  'monitoring-checklist',
  'day7-review',
] as const;

export type LaunchSprintDeliverableId = (typeof LAUNCH_SPRINT_DELIVERABLE_IDS)[number];

/** First-catalogue draft lines per category. A draft drawn from
 *  templates the category actually sells is useful on day one; a
 *  generic list is not, so known categories get their own lines
 *  and anything else gets the neutral starter set. */
const CATALOGUE_DRAFT_ITEMS: Readonly<Record<string, readonly string[]>> = {
  writing: [
    'Short-form post or thread draft from a supplied brief',
    'Long-form article draft from a supplied outline',
    'Editing pass on an existing draft',
  ],
  research: [
    'Source-gathering brief with cited links',
    'Comparison table from supplied criteria',
    'Summary memo from supplied documents',
  ],
  coding: [
    'Small bug fix with a written change summary',
    'Code review pass on a supplied change',
    'Script or automation from a written specification',
  ],
  software: [
    'Small bug fix with a written change summary',
    'Code review pass on a supplied change',
    'Script or automation from a written specification',
  ],
  support: [
    'Ticket triage summary from a supplied queue export',
    'Reply draft set for common questions',
    'Escalation summary for a supplied incident',
  ],
  design: [
    'Single graphic from a supplied brief',
    'Layout revision on an existing file',
    'Asset pack assembled from supplied source files',
  ],
};

export function catalogueDraftItemsForCategory(category: string): string[] {
  const key = category.trim().toLowerCase();
  return [...(CATALOGUE_DRAFT_ITEMS[key] ?? [
    'First service entry drafted from the kit template for this category',
    'Second service entry drafted with scope, inputs, and delivery format',
    'Pricing note for each entry, set by the operator before publishing',
  ])];
}

export function checklistForCategory(category: string): ChecklistItem[] {
  const cat = category.trim() || 'general';
  return [
    {
      id: 'launch-room',
      title: 'Launch room',
      description:
        'A single working space for the sprint: scope, owners, deadlines, and the deliverable list below, visible to the operator throughout.',
    },
    {
      id: 'wallet-policy-review',
      title: 'Wallet-policy review',
      description:
        'Review the clone treasury policy with the operator: spending caps, reserve rule, and the received-first rule for outbound payments.',
    },
    {
      id: 'configuration-profile',
      title: 'Configuration profile',
      description:
        'Complete a configuration profile from the allowlisted template for this clone: category, venues, monitoring, and catalogue settings only.',
    },
    {
      id: 'venue-account-setup',
      title: 'Venue-account setup checklist',
      description:
        'A step-by-step checklist for each venue account the clone will work through, completed by the operator on the operator accounts.',
    },
    {
      id: 'service-catalogue-draft',
      title: 'First service catalogue draft',
      description: `First service catalogue draft from templates for the ${cat} category, ready for the operator to price and publish.`,
      subItems: catalogueDraftItemsForCategory(cat),
    },
    {
      id: 'monitoring-checklist',
      title: 'Monitoring checklist',
      description:
        'Monitoring checklist covering heartbeat, delivery evidence, ledger reporting, and what to check each day of the first week.',
    },
    {
      id: 'day7-review',
      title: '7-day review',
      description:
        'A scheduled 7-day review at the end of the first week: what launched, what is blocked, and the next actions, recorded in writing.',
    },
  ];
}

// ------------------------------------------------------------------
// CONFIGURATION PROFILE TEMPLATE. Allowlist by construction: the
// template is assembled key by key from CONFIG_PROFILE_ALLOWED_KEYS
// and then checked against that same list, so an activation-gate
// field (a wallet destination, a cut percentage) cannot be added
// by accident -- an unlisted key fails the module's own assertion.
// ------------------------------------------------------------------
export const CONFIG_PROFILE_ALLOWED_KEYS = [
  'category',
  'displayName',
  'serviceCategory',
  'language',
  'venuePreferences',
  'operatingNotes',
  'monitoring',
  'catalogueDraft',
] as const;

export function configProfileTemplate(category: string): Record<string, unknown> {
  const cat = category.trim() || 'general';
  const template: Record<string, unknown> = {
    category: cat,
    displayName: '',
    serviceCategory: cat,
    language: 'en',
    venuePreferences: [],
    operatingNotes: '',
    monitoring: { heartbeatEnabled: true, reviewDay: 7 },
    catalogueDraft: catalogueDraftItemsForCategory(cat),
  };
  // Assert by construction: every key shipped is on the allowlist.
  for (const key of Object.keys(template)) {
    if (!(CONFIG_PROFILE_ALLOWED_KEYS as readonly string[]).includes(key)) {
      throw new Error(`config profile template key is not allowlisted: ${key}`);
    }
  }
  return template;
}

// ------------------------------------------------------------------
// THE 7-DAY REVIEW WORKFLOW. States advance one step at a time:
// skipping a state would skip the work that state names (an
// engagement cannot be LAUNCHED before it is CONFIGURED), and
// COMPLETE additionally requires every deliverable above to be
// marked done, so the review cannot close an unfinished sprint.
// ------------------------------------------------------------------
export type LaunchSprintState =
  | 'PAID'
  | 'INTAKE'
  | 'CONFIGURED'
  | 'LAUNCHED'
  | 'DAY7_REVIEW_DUE'
  | 'REVIEWED'
  | 'COMPLETE';

export const LAUNCH_SPRINT_STATE_ORDER: readonly LaunchSprintState[] = [
  'PAID',
  'INTAKE',
  'CONFIGURED',
  'LAUNCHED',
  'DAY7_REVIEW_DUE',
  'REVIEWED',
  'COMPLETE',
];

const NEXT_STATE: Readonly<Partial<Record<LaunchSprintState, LaunchSprintState>>> = {
  PAID: 'INTAKE',
  INTAKE: 'CONFIGURED',
  CONFIGURED: 'LAUNCHED',
  LAUNCHED: 'DAY7_REVIEW_DUE',
  DAY7_REVIEW_DUE: 'REVIEWED',
  REVIEWED: 'COMPLETE',
};

export interface LaunchSprintEngagement {
  cloneWallet: string;
  category: string;
  state: LaunchSprintState;
  completedDeliverableIds: string[];
}

export function createLaunchSprintEngagement(input: {
  cloneWallet: string;
  category: string;
}): LaunchSprintEngagement {
  if (!input.cloneWallet) throw new Error('launch sprint engagement requires a cloneWallet');
  return {
    cloneWallet: input.cloneWallet,
    category: input.category,
    state: 'PAID',
    completedDeliverableIds: [],
  };
}

export function markDeliverableComplete(
  engagement: LaunchSprintEngagement,
  deliverableId: string,
): LaunchSprintEngagement {
  if (!(LAUNCH_SPRINT_DELIVERABLE_IDS as readonly string[]).includes(deliverableId)) {
    throw new Error(`unknown launch sprint deliverable: ${deliverableId}`);
  }
  if (engagement.completedDeliverableIds.includes(deliverableId)) return { ...engagement };
  return {
    ...engagement,
    completedDeliverableIds: [...engagement.completedDeliverableIds, deliverableId],
  };
}

export function deliverablesComplete(engagement: LaunchSprintEngagement): boolean {
  return LAUNCH_SPRINT_DELIVERABLE_IDS.every((id) =>
    engagement.completedDeliverableIds.includes(id),
  );
}

export function transitionLaunchSprint(
  engagement: LaunchSprintEngagement,
  next: LaunchSprintState,
): LaunchSprintEngagement {
  const expected = NEXT_STATE[engagement.state];
  if (expected === undefined) {
    throw new Error(`launch sprint engagement is ${engagement.state} and cannot advance`);
  }
  if (next !== expected) {
    throw new Error(
      `invalid launch sprint transition ${engagement.state} -> ${next}: next state must be ${expected}`,
    );
  }
  if (next === 'COMPLETE' && !deliverablesComplete(engagement)) {
    throw new Error('cannot complete a launch sprint before all deliverables are complete');
  }
  return { ...engagement, state: next };
}

// ------------------------------------------------------------------
// OFFER PAGE COPY. Page-length, fixed scope, fixed price. It is run
// through the catalog copy guard at module scope below, the same
// way the catalog validates its own one-line copy at load.
// ------------------------------------------------------------------
export const LAUNCH_SPRINT_OFFER_COPY = `Done-for-You Launch Sprint -- $249, prepaid

A working clone, not a repository and a weekend of configuration.

The Launch Sprint is implementation work, done with you on your own clone, for a single prepaid price of $249. The sprint fee is separate from the $5 franchise registration: registration activates the franchise, and the sprint pays for the hands-on setup work described on this page. Payment is prepaid before work begins, under the sprint payment purpose recorded with your order.

What the sprint delivers, in full:

1. Launch room -- a single working space for the sprint, with scope, owners, deadlines, and this deliverable list visible to you throughout.
2. Wallet-policy review -- your clone treasury policy reviewed line by line: spending caps, the reserve rule, and the received-first rule that governs outbound payments.
3. Configuration profile -- a completed configuration profile for your clone, built from the kit template: category, venue preferences, monitoring settings, and catalogue settings.
4. Venue-account setup checklist -- a step-by-step checklist for each venue account your clone will work through, so each account is set up in the right order with nothing missed.
5. First service catalogue draft -- a first catalogue draft built from the kit templates for your category, with service entries you can price, edit, and publish as your own.
6. Monitoring checklist -- the daily monitoring checklist for the first week: heartbeat, delivery evidence, ledger reporting, and the checks that catch a stalled job early.
7. 7-day review -- a review on day seven of the engagement: what launched, what is blocked, and the next actions, recorded in writing.

Custody does not change hands. The operator keeps custody of keys at all times: wallet keys, account credentials, and seed phrases stay with the operator, and the sprint is carried out through checklists, profiles, and reviews the operator applies on the operator accounts. Nothing in the sprint requires handing control of a wallet or an account to anyone else.

The work is delivered in stages -- intake, configuration, launch, and the day-seven review -- and the engagement closes only when every deliverable on the list above is complete.

No earnings guarantee. This page sells implementation work: setup, configuration, drafts, checklists, and a review, delivered in full. What a clone does with that setup afterwards is the operator's business and the operator's results, and no part of this offer promises any particular outcome from it.`;

// The catalog price and this module's price must never drift: the
// sprint is mechanism 1, and its catalog entry is the public record.
if (offerById(LAUNCH_SPRINT_OFFER_ID).priceCents !== LAUNCH_SPRINT_PRICE_CENTS) {
  throw new Error('launch sprint price drifted from the offer catalog');
}
assertCleanCopy(LAUNCH_SPRINT_OFFER_COPY, 'launch sprint offer copy');
for (const item of checklistForCategory('general')) {
  assertCleanCopy(`${item.title} ${item.description}`, `launch sprint checklist ${item.id}`);
}
