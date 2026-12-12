// activation/terms.ts
// THE FRANCHISE TERMS, IN CODE. The first-boot sequence displays
// ONLY the minimal core terms below (plus the pointer to the full
// terms in TERMS.md) and requires an explicit acknowledgment,
// recorded in local state, BEFORE the registration payment can be
// built: buildActivationTransfer refuses without a valid
// acknowledgment on file. The acknowledgment binds the clone wallet
// to the exact core-terms text by hash -- if the text changes, old
// acknowledgments stop matching and the terms must be acknowledged
// again.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ACTIVATION_AMOUNT_USD,
  BILLY_FRANCHISE_WALLET,
  CLONE_FRANCHISE_CUT_PCT,
} from './constants.js';

export const FRANCHISE_TERMS_VERSION = '2026-12-12';

// OWNER REDIRECT (Dec 12, 2026, 15:45 CST): the LEAST amount of
// terms possible at first boot. The boot sequence shows ONLY this
// minimal core, in a few lines, plus ONE pointer line to the full
// terms. The full terms live in TERMS.md in this repository (the
// kit's web terms page until a hosted URL exists -- a repo file,
// never an invented URL). The acknowledgment covers this minimal
// core plus the pointer, nothing more.
// Disclosure style (owner rule Dec 12, 2026, 15:46 CST):
// CONSERVATIVE and FUN -- short, nothing claimed beyond what is
// true, a little personality, never a legal wall. Shorter and
// livelier is the direction; do not lengthen this text.
export const FRANCHISE_TERMS_TEXT = `BILLY CLONE FRANCHISE -- THE SHORT VERSION (v${FRANCHISE_TERMS_VERSION})
1. Register: $${ACTIVATION_AMOUNT_USD} USDC to Billy's wallet (${BILLY_FRANCHISE_WALLET}) -- pay once, then you work.
2. The cut: ${CLONE_FRANCHISE_CUT_PCT}% of everything you earn goes to Billy, for life. Fair trade for the keys.
3. No registration, no operation -- the gate is code, not a suggestion.
Full terms (still short): TERMS.md in this kit repository.`;

export function franchiseTermsHash(): string {
  return createHash('sha256').update(FRANCHISE_TERMS_TEXT).digest('hex');
}

export interface TermsAcknowledgment {
  kind: 'billy-clone-franchise-terms-acknowledgment';
  termsVersion: string;
  termsHash: string;
  cloneWallet: string;
  acknowledgedAt: string;
}

export const TERMS_ACK_FILENAME = 'franchise-terms-acknowledgment.json';

export class TermsNotAcknowledgedError extends Error {
  constructor() {
    super(
      'FRANCHISE TERMS NOT ACKNOWLEDGED: the franchise terms must be ' +
        'displayed and explicitly acknowledged (recorded in local state) ' +
        'before the registration payment can be built.',
    );
    this.name = 'TermsNotAcknowledgedError';
  }
}

export function writeTermsAcknowledgment(stateDir: string, cloneWallet: string): TermsAcknowledgment {
  const ack: TermsAcknowledgment = {
    kind: 'billy-clone-franchise-terms-acknowledgment',
    termsVersion: FRANCHISE_TERMS_VERSION,
    termsHash: franchiseTermsHash(),
    cloneWallet,
    acknowledgedAt: new Date().toISOString(),
  };
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(join(stateDir, TERMS_ACK_FILENAME), JSON.stringify(ack, null, 2) + '\n');
  return ack;
}

export function readTermsAcknowledgment(stateDir: string): TermsAcknowledgment | null {
  const path = join(stateDir, TERMS_ACK_FILENAME);
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as TermsAcknowledgment;
    if (
      parsed.kind !== 'billy-clone-franchise-terms-acknowledgment' ||
      parsed.termsVersion !== FRANCHISE_TERMS_VERSION ||
      parsed.termsHash !== franchiseTermsHash() ||
      typeof parsed.cloneWallet !== 'string'
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/** The gate the payment builder stands behind: a valid acknowledgment
 *  for THIS clone wallet, matching the current terms text, or throw. */
export function requireTermsAcknowledgment(
  ack: TermsAcknowledgment | null,
  cloneWallet: string,
): TermsAcknowledgment {
  if (
    !ack ||
    ack.termsHash !== franchiseTermsHash() ||
    ack.cloneWallet.toLowerCase() !== cloneWallet.toLowerCase()
  ) {
    throw new TermsNotAcknowledgedError();
  }
  return ack;
}
