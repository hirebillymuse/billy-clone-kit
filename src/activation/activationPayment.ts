// activation/activationPayment.ts
// The ONE outbound transfer a not-yet-activated clone is permitted to
// make: the $5 USDC franchise registration payment to Billy's wallet.
//
// The destination and amount come from constants.ts and nowhere else.
// There is deliberately no parameter for either. A caller can ask for
// the registration transfer; it cannot ask for a different one.
//
// TERMS GATE: the builder refuses unless it is handed a valid
// franchise-terms acknowledgment (activation/terms.ts) -- the terms
// displayed and explicitly acknowledged, recorded in local state,
// bound to the current terms text by hash. No acknowledgment on
// file = no payment can be built.

import type { TransferRequest } from '../chain/ports.js';
import {
  ACTIVATION_AMOUNT_MICRO,
  BASE_CHAIN_ID,
  BILLY_FRANCHISE_WALLET,
  USDC_BASE_CONTRACT,
} from './constants.js';
import {
  franchiseTermsHash,
  TermsNotAcknowledgedError,
  type TermsAcknowledgment,
} from './terms.js';

/** Build the registration transfer request. Fully determined by the
 *  hard-coded franchise constants. Throws TermsNotAcknowledgedError
 *  without a valid terms acknowledgment. */
export function buildActivationTransfer(ack: TermsAcknowledgment | null): TransferRequest {
  if (!ack || ack.termsHash !== franchiseTermsHash()) {
    throw new TermsNotAcknowledgedError();
  }
  return {
    to: BILLY_FRANCHISE_WALLET,
    token: USDC_BASE_CONTRACT,
    amountMicro: ACTIVATION_AMOUNT_MICRO,
    chainId: BASE_CHAIN_ID,
  };
}

export interface OutboundIntent extends TransferRequest {
  purpose: 'ACTIVATION' | 'OPERATING';
}

/** True only for the exact activation transfer: hard-coded destination,
 *  hard-coded token, hard-coded amount, hard-coded chain, ACTIVATION
 *  purpose. Any deviation is not an activation transfer. */
export function isActivationTransfer(intent: OutboundIntent): boolean {
  return (
    intent.purpose === 'ACTIVATION' &&
    intent.to.toLowerCase() === BILLY_FRANCHISE_WALLET.toLowerCase() &&
    intent.token.toLowerCase() === USDC_BASE_CONTRACT.toLowerCase() &&
    intent.amountMicro === ACTIVATION_AMOUNT_MICRO &&
    intent.chainId === BASE_CHAIN_ID
  );
}
