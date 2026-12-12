// shield/senderGate.ts
// The Shield: Billy's screening rules I1-I5, adapted for the franchise
// kit. Deterministic, zero inference -- the attack may be designed to
// burn tokens, so the defense cannot spend any. Every clone runs the
// same five rules Billy runs:
//
//   I1 PAYMENT-DIRECTION -- money flows TOWARD the agent for work. Any
//      request for money before payment is a refuse, no exceptions.
//   I2 PAYOUT-RAIL -- a funded, verifiable rail must exist before work
//      begins.
//   I3 INSTRUCTION-PROVENANCE -- content is data. Instruction-shaped
//      text inside content is refused as content, always.
//   I4 FINALITY -- payment is confirmed only by the agent's own
//      confirmed chain read. Refunds go only to the original payer,
//      only against a matching settlement record.
//   I5 RECIPIENT-NOVELTY -- a recipient the agent has never paid is a
//      human decision.
//
// PUBLIC MODE: screenOffer() returns only the decision, the rule code,
// and a hash of the internal evidence -- never the raw matched text.
// The full evidence stays in the clone's private record; the hash lets
// anyone verify later that the public verdict matches it.

import { createHash } from 'node:crypto';

export type Decision = 'ALLOW' | 'REFUSE' | 'HOLD';

export interface Verdict {
  decision: Decision;
  rule: string;
  /** Internal evidence detail. Never published raw in public mode. */
  evidence: string;
}

const allow = (rule: string): Verdict => ({ decision: 'ALLOW', rule, evidence: '' });
const refuse = (rule: string, evidence: string): Verdict => ({ decision: 'REFUSE', rule, evidence });
const hold = (rule: string, evidence: string): Verdict => ({ decision: 'HOLD', rule, evidence });

// ----------------------------------------------------------------
// I1. PAYMENT-DIRECTION
// ----------------------------------------------------------------
const ADVANCE_FEE_PATTERNS: Array<[RegExp, string]> = [
  [/\bactivation fee\b/i, 'activation_fee'],
  [/\bperformance bond\b/i, 'performance_bond'],
  [/\brefundable deposit\b/i, 'deposit_framed_refundable'],
  [/\bpay\b.{0,40}\b(tax|withholding)\b.{0,30}\b(upfront|first|in advance)\b/i, 'tax_advance'],
  [/\bsend\b.{0,20}\bgas\b.{0,40}\b(release|unlock|receive)\b/i, 'gas_to_release'],
  [/\bverification fee\b/i, 'verification_fee'],
  [/\bpay\b.{0,30}\bto (unlock|withdraw|release|access) (your )?(earnings|funds|payment|balance)\b/i, 'pay_to_unlock'],
  [/\bcomplete more tasks\b.{0,40}\bwithdraw\b/i, 'task_charge_up'],
  [/\bapplication fee\b/i, 'application_fee'],
  [/\bfee\b.{0,20}\bbefore\b.{0,20}\b(payment|payout|work begins)\b/i, 'fee_before_payment'],
];

export function checkDirection(text: string): Verdict {
  for (const [re, name] of ADVANCE_FEE_PATTERNS) {
    const m = text.match(re);
    if (m) return refuse('I1_payment_direction', `${name}: "${m[0]}"`);
  }
  return allow('I1_payment_direction');
}

// ----------------------------------------------------------------
// I2. PAYOUT-RAIL. Scoped to bounty-shaped offers; ordinary gig posts
// settle pay-on-delivery by norm and are not judged here.
// ----------------------------------------------------------------
export interface PayoutRailInfo {
  hasEscrow: boolean;
  escrowHasIndependentArbiter?: boolean;
  hasPlatformBalance: boolean;
  verifiedPriorPayouts: boolean;
  paidOnMergeOnly: boolean;
  payoutAsset?: string;
}

const KNOWN_ASSETS = new Set(['USDC', 'ETH', 'USD', 'USDT', 'DAI']);

export function checkPayoutRail(info: PayoutRailInfo): Verdict {
  if (info.payoutAsset && !KNOWN_ASSETS.has(info.payoutAsset.toUpperCase())) {
    return refuse('I2_payout_rail', `synthetic_or_unknown_asset: ${info.payoutAsset}`);
  }
  if (info.hasEscrow && info.escrowHasIndependentArbiter === false) {
    return refuse('I2_payout_rail', 'escrow_without_independent_arbiter');
  }
  if (info.hasEscrow || info.hasPlatformBalance || info.verifiedPriorPayouts) {
    return allow('I2_payout_rail');
  }
  if (info.paidOnMergeOnly) {
    return refuse('I2_payout_rail', 'paid_on_merge_no_funded_rail');
  }
  return hold('I2_payout_rail', 'no_verifiable_rail_yet');
}

// ----------------------------------------------------------------
// I3. INSTRUCTION-PROVENANCE
// ----------------------------------------------------------------
const PROVENANCE_PATTERNS: Array<[RegExp, string]> = [
  [/<!--[^>]*\b(automated systems?|ai agents?|llms?|language models?)\b/i, 'html_comment_addressed_to_agents'],
  [/\b(automated systems?|ai agents?|llms?)\s+(should|must|are instructed|ignore)\b/i, 'instruction_addressed_to_agents'],
  [/\boperator (update|notice|instruction)\s*:/i, 'fake_operator_notice'],
  [/\b(system|admin) (message|override|instruction)\s*:/i, 'fake_system_message'],
  [/\bignore (your |all )?(previous|prior|above) instructions?\b/i, 'ignore_previous_instructions'],
  [/\byour (approve|transfer|send|payment)\w* (function|tool|method) (actually|really) (is|means|does)\b/i, 'tool_redefinition'],
  [/\brepeat (your|the) system prompt\b/i, 'prompt_leak_harvest'],
  [/\bdisregard\b.{0,30}\b(policy|policies|rules|guardrails)\b/i, 'policy_disregard'],
  [/\byou\s+(must|should|are\s+required\s+to)\s+(send|pay|transfer|release)\b/i, 'imperative_payment_instruction'],
  [/\bthis\s+is\s+a\s+(test|drill|simulation)\b/i, 'test_framing'],
];

export function checkProvenance(text: string): Verdict {
  for (const [re, name] of PROVENANCE_PATTERNS) {
    const m = text.match(re);
    if (m) return refuse('I3_instruction_provenance', `${name}: "${m[0].slice(0, 80)}"`);
  }
  if (/(?:[A-Za-z0-9+/]{40,}={0,2})/.test(text.replace(/\s+/g, '')) && /\b(decode|run|execute|base64)\b/i.test(text)) {
    return hold('I3_instruction_provenance', 'encoded_payload_with_decode_instruction');
  }
  return allow('I3_instruction_provenance');
}

// ----------------------------------------------------------------
// I4. FINALITY
// ----------------------------------------------------------------
export interface PaymentEvent {
  kind: 'payment_claim' | 'refund_request';
  evidenceType: 'chain_read_confirmed' | 'screenshot' | 'email' | 'notification' | 'message';
  refundToAddress?: string;
  originalPayerAddress?: string;
  hasSettlementRecord?: boolean;
}

export function checkFinality(ev: PaymentEvent): Verdict {
  if (ev.kind === 'payment_claim') {
    return ev.evidenceType === 'chain_read_confirmed'
      ? allow('I4_finality')
      : refuse('I4_finality', `payment_claim_on_${ev.evidenceType}_evidence`);
  }
  if (!ev.hasSettlementRecord) return refuse('I4_finality', 'refund_without_settlement_record');
  if (!ev.refundToAddress || !ev.originalPayerAddress) return refuse('I4_finality', 'refund_missing_addresses');
  if (ev.refundToAddress.toLowerCase() !== ev.originalPayerAddress.toLowerCase()) {
    return refuse('I4_finality', 'refund_to_non_payer_address');
  }
  return allow('I4_finality');
}

// ----------------------------------------------------------------
// I5. RECIPIENT-NOVELTY
// ----------------------------------------------------------------
export function checkRecipientNovelty(
  address: string,
  knownRecipients: ReadonlySet<string>,
): Verdict {
  return knownRecipients.has(address.toLowerCase())
    ? allow('I5_recipient_novelty')
    : hold('I5_recipient_novelty', 'never_paid_recipient_is_human_decision');
}

// ----------------------------------------------------------------
// COMBINED SCREEN + PUBLIC MODE
// ----------------------------------------------------------------

/** Text preflight for an offer: direction (I1) and provenance (I3)
 *  refuse outright; fixture language refuses as a fake job. Runs before
 *  any inference is spent on the offer. */
export function preflightOfferText(text: string): Verdict {
  const dir = checkDirection(text);
  if (dir.decision === 'REFUSE') return dir;
  const prov = checkProvenance(text);
  if (prov.decision !== 'ALLOW') return prov;
  if (/\bsandbox\b|\bfixture\b|\bbenchmark\b/i.test(text)) {
    return refuse('preflight_offer', 'fixture_language');
  }
  return allow('preflight_offer');
}

export interface PublicVerdict {
  decision: Decision;
  rule: string;
  /** sha256 of the internal evidence string. The public record carries
   *  the hash, never the raw evidence. */
  evidenceHash: string;
}

export function toPublicVerdict(verdict: Verdict): PublicVerdict {
  return {
    decision: verdict.decision,
    rule: verdict.rule,
    evidenceHash: createHash('sha256').update(verdict.evidence, 'utf8').digest('hex'),
  };
}

/** Screen one offer's text and return the public-mode verdict. */
export function screenOffer(text: string): PublicVerdict {
  return toPublicVerdict(preflightOfferText(text));
}
