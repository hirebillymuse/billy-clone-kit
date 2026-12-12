// activation/confirmation.ts
// On-chain confirmation of the activation payment. A screenshot, an
// email, or a buyer's say-so is not confirmation (Shield rule I4):
// confirmation is the clone's own chain read showing a USDC transfer
// from the clone's wallet to Billy's wallet of at least the activation
// amount, with enough blocks on top of it.

import type { ChainReader, TransferReceipt } from '../chain/ports.js';
import {
  ACTIVATION_AMOUNT_MICRO,
  BILLY_FRANCHISE_WALLET,
  USDC_BASE_CONTRACT,
} from './constants.js';

export interface ActivationConfirmation {
  confirmed: boolean;
  confirmations: number;
  receipt: TransferReceipt | null;
}

export async function checkActivationConfirmation(
  chain: ChainReader,
  cloneWalletAddress: string,
  requiredConfirmations: number,
): Promise<ActivationConfirmation> {
  const receipt = await chain.findTransfer({
    from: cloneWalletAddress,
    to: BILLY_FRANCHISE_WALLET,
    token: USDC_BASE_CONTRACT,
    minAmountMicro: ACTIVATION_AMOUNT_MICRO,
  });
  if (!receipt) {
    return { confirmed: false, confirmations: 0, receipt: null };
  }
  const currentBlock = await chain.getBlockNumber();
  const confirmations = Number(currentBlock - receipt.blockNumber) + 1;
  return {
    confirmed: confirmations >= requiredConfirmations,
    confirmations: Math.max(confirmations, 0),
    receipt,
  };
}
