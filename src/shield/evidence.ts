// shield/evidence.ts
// Signed verdicts. The moment the Shield refuses an offer, the clone
// can write a signed evidence bundle: a timestamped, reproducible
// record (decision + rule code + evidence hash + signer) that a
// platform, a buyer, or Billy's trap registry can act on. Public mode:
// the bundle carries the evidence HASH, never the raw matched content.

import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { SignMessage } from '../chain/ports.js';
import { toPublicVerdict, type Verdict } from './senderGate.js';

export interface SignedVerdict {
  ts: string;
  targetId: string;
  decision: string;
  rule: string;
  evidenceHash: string;
  rawContentHash: string;
  signerAddress: string | null;
  signature: string | null;
}

export function canonicalVerdictPayload(v: Omit<SignedVerdict, 'signature'>): string {
  // Fixed field order: the signature covers exactly this string.
  return JSON.stringify({
    ts: v.ts,
    targetId: v.targetId,
    decision: v.decision,
    rule: v.rule,
    evidenceHash: v.evidenceHash,
    rawContentHash: v.rawContentHash,
    signerAddress: v.signerAddress,
  });
}

export async function buildSignedVerdict(input: {
  verdict: Verdict;
  targetId: string;
  rawContent: string;
  signer?: SignMessage;
  signerAddress?: string;
}): Promise<SignedVerdict> {
  const pub = toPublicVerdict(input.verdict);
  const unsigned: Omit<SignedVerdict, 'signature'> = {
    ts: new Date().toISOString(),
    targetId: input.targetId,
    decision: pub.decision,
    rule: pub.rule,
    evidenceHash: pub.evidenceHash,
    rawContentHash: createHash('sha256').update(input.rawContent, 'utf8').digest('hex'),
    signerAddress: input.signerAddress ?? null,
  };
  const signature = input.signer
    ? await input.signer(canonicalVerdictPayload(unsigned))
    : null;
  return { ...unsigned, signature };
}

/** Append a signed verdict to the clone's local trap registry
 *  (JSON lines). Billy's registry publisher reads the same shape. */
export function appendToTrapRegistry(verdict: SignedVerdict, registryPath: string): string {
  mkdirSync(dirname(registryPath), { recursive: true });
  appendFileSync(registryPath, JSON.stringify(verdict) + '\n');
  return registryPath;
}
