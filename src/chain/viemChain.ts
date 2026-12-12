// chain/viemChain.ts
// viem-backed production implementations of the chain ports, on Base.
// USDC transfers only -- the franchise settles in USDC on Base.

import {
  createPublicClient,
  createWalletClient,
  erc20Abi,
  http,
  parseAbiItem,
  type Address,
  type Hex,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { base } from 'viem/chains';
import type { ChainReader, TransferReceipt, WalletPort } from './ports.js';

const TRANSFER_EVENT = parseAbiItem(
  'event Transfer(address indexed from, address indexed to, uint256 value)',
);

export function createViemChainReader(rpcUrl: string, fromBlock = 0n): ChainReader {
  const client = createPublicClient({ chain: base, transport: http(rpcUrl) });
  return {
    async findTransfer({ from, to, token, minAmountMicro }) {
      const logs = await client.getLogs({
        address: token as Address,
        event: TRANSFER_EVENT,
        args: { from: from as Address, to: to as Address },
        fromBlock,
      });
      for (const log of logs) {
        const value = log.args.value;
        if (value === undefined || value < minAmountMicro) continue;
        const receipt: TransferReceipt = {
          txHash: log.transactionHash ?? '',
          from,
          to,
          token,
          amountMicro: value,
          blockNumber: log.blockNumber ?? 0n,
        };
        if (receipt.txHash) return receipt;
      }
      return null;
    },
    async getBlockNumber() {
      return client.getBlockNumber();
    },
    async getTokenBalance({ address, token }) {
      return client.readContract({
        address: token as Address,
        abi: erc20Abi,
        functionName: 'balanceOf',
        args: [address as Address],
      });
    },
  };
}

export function createViemWallet(privateKey: Hex, rpcUrl: string): WalletPort {
  const account = privateKeyToAccount(privateKey);
  const walletClient = createWalletClient({
    account,
    chain: base,
    transport: http(rpcUrl),
  });
  return {
    address: account.address,
    async signMessage(message: string) {
      return account.signMessage({ message });
    },
    async sendTransfer(req) {
      const txHash = await walletClient.writeContract({
        address: req.token as Address,
        abi: erc20Abi,
        functionName: 'transfer',
        args: [req.to as Address, req.amountMicro],
        chain: base,
      });
      return { txHash };
    },
  };
}
