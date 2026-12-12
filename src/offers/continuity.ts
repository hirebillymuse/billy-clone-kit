// offers/continuity.ts
// Monitored Succession Continuity Service (mechanism 6;
// offers/catalog.ts). $79 setup plus $5/month: a continuity plan
// for a clone business -- designated successor, heartbeat
// check-ins, missed-heartbeat escalation, and a signed
// history/export packet for an orderly transfer.
//
// THE NO-KEYS RULE, ENFORCED IN CODE: Billy never receives or
// stores wallet keys or seed phrases. A plan holds only an opaque
// successor contact and an instruction packet REFERENCE (a hash
// or storage ref the operator supplies) -- never the packet
// contents, and never any key material. createPlan rejects, by
// field name and by value shape, anything that looks like key
// material, so a key cannot enter a plan through this module at
// all.

import { offerById } from './catalog.js';
import type { ConfirmedPaymentEntry } from '../ledger/agencyLedger.js';

export const CONTINUITY_OFFER_ID = 'succession_continuity';
export const SETUP_CENTS = 7_900; // $79 setup
export const MONTHLY_CENTS = 500; // $5/month

// The catalog is the price source alongside the registry; fail at
// load if this module's constants ever drift from it.
{
  const offer = offerById(CONTINUITY_OFFER_ID);
  if (offer.priceCents !== SETUP_CENTS || offer.monthlyCents !== MONTHLY_CENTS) {
    throw new Error('continuity price drift against the offers catalog');
  }
}

export type ContinuityState = 'ACTIVE' | 'GRACE' | 'ESCALATED' | 'TRANSFERRED';

export interface ContinuityEvent {
  type: 'CREATED' | 'HEARTBEAT' | 'GRACE' | 'ESCALATED' | 'TRANSFERRED';
  /** Why the event was recorded (the escalation reason, for
   *  ESCALATED events). */
  reason: string;
  /** ISO timestamp. */
  at: string;
}

export interface ContinuityPlan {
  cloneWallet: string;
  /** Opaque successor contact (an address or handle string). Its
   *  contents are the operator's business, never parsed here. */
  successorContact: string;
  /** A hash/ref string for the operator's own encrypted
   *  instruction packet, supplied by the operator. NEVER the
   *  packet contents -- this module has no field that could hold
   *  them. */
  instructionPacketRef: string;
  heartbeatIntervalDays: number;
  /** ISO timestamp of the last heartbeat check-in. */
  lastHeartbeatAt: string;
  state: ContinuityState;
  /** ISO timestamp the plan was created. */
  createdAt: string;
  events: ContinuityEvent[];
}

// ------------------------------------------------------------------
// NO-KEYS VALIDATION. Two independent nets, both run over the
// whole input record, recursively:
//  1. Field names: any key that names key material is refused.
//  2. Value shape: any string that looks like a seed phrase (12 or
//     more lowercase words in a row) is refused, whatever field it
//     arrived in.
// ------------------------------------------------------------------
const FORBIDDEN_KEY_PATTERN = /seed|mnemonic|private_?key|secret|password/i;
const MNEMONIC_SHAPE_PATTERN = /(?:\b[a-z]{2,}\b\s+){11,}\b[a-z]{2,}\b/;

export function assertNoKeyMaterial(value: unknown, path = 'input'): void {
  if (typeof value === 'string') {
    if (MNEMONIC_SHAPE_PATTERN.test(value.trim())) {
      throw new Error(
        `continuity plan refused: ${path} looks like a seed phrase; ` +
          'Billy never receives or stores wallet keys or seed phrases',
      );
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, i) => assertNoKeyMaterial(item, `${path}[${i}]`));
    return;
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, nested] of Object.entries(value)) {
      if (FORBIDDEN_KEY_PATTERN.test(key)) {
        throw new Error(
          `continuity plan refused: field "${key}" names key material; ` +
            'Billy never receives or stores wallet keys or seed phrases',
        );
      }
      assertNoKeyMaterial(nested, `${path}.${key}`);
    }
  }
}

function requiredString(fields: Record<string, unknown>, name: string): string {
  const value = fields[name];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`continuity plan requires a non-empty string field: ${name}`);
  }
  return value;
}

function optionalIsoString(fields: Record<string, unknown>, name: string): string | undefined {
  const value = fields[name];
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
    throw new Error(`continuity plan field ${name} must be an ISO timestamp string`);
  }
  return value;
}

/** Create a continuity plan from a raw fields record. The record
 *  is scanned for key material FIRST (see above) -- a record
 *  carrying a seed phrase or a private-key field throws before
 *  any plan exists. */
export function createPlan(input: Record<string, unknown>): ContinuityPlan {
  assertNoKeyMaterial(input);

  const cloneWallet = requiredString(input, 'cloneWallet');
  const successorContact = requiredString(input, 'successorContact');
  const instructionPacketRef = requiredString(input, 'instructionPacketRef');

  const heartbeatIntervalDays = input['heartbeatIntervalDays'];
  if (
    typeof heartbeatIntervalDays !== 'number' ||
    !Number.isInteger(heartbeatIntervalDays) ||
    heartbeatIntervalDays <= 0
  ) {
    throw new Error('continuity plan requires heartbeatIntervalDays as a positive integer');
  }

  const createdAt = optionalIsoString(input, 'createdAt') ?? new Date().toISOString();
  const lastHeartbeatAt = optionalIsoString(input, 'lastHeartbeatAt') ?? createdAt;

  return {
    cloneWallet,
    successorContact,
    instructionPacketRef,
    heartbeatIntervalDays,
    lastHeartbeatAt,
    state: 'ACTIVE',
    createdAt,
    events: [{ type: 'CREATED', reason: 'continuity plan created', at: createdAt }],
  };
}

const DAY_MS = 86_400_000;

function parseAt(at: string, what: string): number {
  const ms = Date.parse(at);
  if (Number.isNaN(ms)) throw new Error(`${what} must be an ISO timestamp string`);
  return ms;
}

/** Record a heartbeat check-in: the plan returns to ACTIVE and
 *  the check-in time becomes the new last-heartbeat time. */
export function heartbeat(plan: ContinuityPlan, at: string): ContinuityPlan {
  parseAt(at, 'heartbeat time');
  plan.lastHeartbeatAt = at;
  plan.state = 'ACTIVE';
  plan.events.push({ type: 'HEARTBEAT', reason: 'heartbeat check-in recorded', at });
  return plan;
}

/** Evaluate a plan's state at a moment in time, from the gap
 *  since its last heartbeat:
 *   - missed by <= one interval:  ACTIVE
 *   - missed by <= two intervals: GRACE
 *   - missed by more:             ESCALATED, with an escalation
 *     record appended to the plan's events list. */
export function evaluateContinuity(plan: ContinuityPlan, at: string): ContinuityPlan {
  const missedMs = parseAt(at, 'evaluation time') - parseAt(plan.lastHeartbeatAt, 'lastHeartbeatAt');
  const intervalMs = plan.heartbeatIntervalDays * DAY_MS;

  if (missedMs <= intervalMs) {
    plan.state = 'ACTIVE';
    return plan;
  }
  if (missedMs <= 2 * intervalMs) {
    if (plan.state !== 'GRACE') {
      plan.events.push({
        type: 'GRACE',
        reason: 'heartbeat missed by more than one interval',
        at,
      });
    }
    plan.state = 'GRACE';
    return plan;
  }

  if (plan.state !== 'ESCALATED') {
    plan.events.push({
      type: 'ESCALATED',
      reason: 'heartbeat missed by more than two intervals; successor continuity escalation opened',
      at,
    });
  }
  plan.state = 'ESCALATED';
  return plan;
}

// ------------------------------------------------------------------
// THE TRANSFER PACKET. The signed-history/export packet used for
// an orderly transfer: clone wallet, a plan summary WITHOUT any
// instruction contents (the packet ref itself is left out -- a
// transfer proves history, it does not hand over instructions),
// the confirmed payment history export, and the registry-transfer
// checklist.
// ------------------------------------------------------------------
export interface TransferPacket {
  offerId: string;
  cloneWallet: string;
  planSummary: {
    successorContact: string;
    heartbeatIntervalDays: number;
    lastHeartbeatAt: string;
    state: ContinuityState;
    createdAt: string;
  };
  confirmedPaymentHistory: ConfirmedPaymentEntry[];
  registryTransferChecklist: string[];
  events: ContinuityEvent[];
  generatedAt: string;
}

export const REGISTRY_TRANSFER_CHECKLIST: readonly string[] = [
  'Verify the designated successor contact on file matches the operator instruction on record',
  'Export the confirmed payment history and include it in the transfer packet',
  'Update the clone registry record to the successor as the new operator of record',
  'Confirm the clone wallet address is unchanged; wallets are never re-keyed through this service',
  'Record the transfer in the plan events list and close the prior heartbeat schedule',
  'Open a new heartbeat schedule under the successor',
];

export function buildTransferPacket(
  plan: ContinuityPlan,
  entries: ConfirmedPaymentEntry[],
  at?: string,
): TransferPacket {
  const generatedAt = at ?? new Date().toISOString();
  parseAt(generatedAt, 'packet generation time');
  return {
    offerId: CONTINUITY_OFFER_ID,
    cloneWallet: plan.cloneWallet,
    planSummary: {
      successorContact: plan.successorContact,
      heartbeatIntervalDays: plan.heartbeatIntervalDays,
      lastHeartbeatAt: plan.lastHeartbeatAt,
      state: plan.state,
      createdAt: plan.createdAt,
    },
    confirmedPaymentHistory: entries.map((entry) => ({ ...entry })),
    registryTransferChecklist: [...REGISTRY_TRANSFER_CHECKLIST],
    events: plan.events.map((event) => ({ ...event })),
    generatedAt,
  };
}
