// activation/receipt.ts
// The local activation receipt: the clone's durable record that its
// franchise activation confirmed on-chain. Written once by the boot
// sequence after a verified chain read, signed by the clone's own
// wallet, and read back on every subsequent boot so the clone does not
// pay twice. If the receipt file is lost, the boot sequence re-derives
// it from the chain (the payment, not the file, is the fact).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SignMessage, TransferReceipt } from '../chain/ports.js';
import { BILLY_FRANCHISE_WALLET } from './constants.js';

export interface ActivationReceipt {
  kind: 'billy-clone-franchise-activation';
  cloneWallet: string;
  billyWallet: string;
  txHash: string;
  /** Amount in USDC smallest units, as a decimal string (JSON-safe bigint). */
  amountMicro: string;
  blockNumber: string;
  confirmedAt: string;
  signature: string | null;
}

export const ACTIVATION_RECEIPT_FILENAME = 'activation-receipt.json';

export function canonicalReceiptPayload(r: Omit<ActivationReceipt, 'signature'>): string {
  // Fixed field order: the signature covers exactly this string.
  return JSON.stringify({
    kind: r.kind,
    cloneWallet: r.cloneWallet,
    billyWallet: r.billyWallet,
    txHash: r.txHash,
    amountMicro: r.amountMicro,
    blockNumber: r.blockNumber,
    confirmedAt: r.confirmedAt,
  });
}

export async function buildActivationReceipt(
  transfer: TransferReceipt,
  signMessage?: SignMessage,
): Promise<ActivationReceipt> {
  const unsigned: Omit<ActivationReceipt, 'signature'> = {
    kind: 'billy-clone-franchise-activation',
    cloneWallet: transfer.from,
    billyWallet: BILLY_FRANCHISE_WALLET,
    txHash: transfer.txHash,
    amountMicro: transfer.amountMicro.toString(),
    blockNumber: transfer.blockNumber.toString(),
    confirmedAt: new Date().toISOString(),
  };
  const signature = signMessage ? await signMessage(canonicalReceiptPayload(unsigned)) : null;
  return { ...unsigned, signature };
}

export function writeActivationReceipt(stateDir: string, receipt: ActivationReceipt): string {
  mkdirSync(stateDir, { recursive: true });
  const path = join(stateDir, ACTIVATION_RECEIPT_FILENAME);
  writeFileSync(path, JSON.stringify(receipt, null, 2) + '\n');
  return path;
}

export function readActivationReceipt(stateDir: string): ActivationReceipt | null {
  const path = join(stateDir, ACTIVATION_RECEIPT_FILENAME);
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as ActivationReceipt;
    if (
      parsed.kind !== 'billy-clone-franchise-activation' ||
      parsed.billyWallet.toLowerCase() !== BILLY_FRANCHISE_WALLET.toLowerCase() ||
      typeof parsed.txHash !== 'string'
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
