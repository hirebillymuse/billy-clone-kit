// chain/ports.ts
// Ports (interfaces) for every chain interaction. Production code uses
// the viem-backed implementations in viemChain.ts; tests inject mocks,
// so no test ever touches a live chain or moves real funds.

export interface TransferRequest {
  /** Recipient address (0x...). */
  to: string;
  /** ERC-20 token contract address. */
  token: string;
  /** Amount in the token's smallest unit (USDC: 6 decimals, so $1 = 1_000_000). */
  amountMicro: bigint;
  chainId: number;
}

export interface TransferReceipt {
  txHash: string;
  from: string;
  to: string;
  token: string;
  amountMicro: bigint;
  blockNumber: bigint;
}

export interface ChainReader {
  /**
   * Find the earliest transfer of at least minAmountMicro of `token`
   * from `from` to `to`, or null if none exists.
   */
  findTransfer(params: {
    from: string;
    to: string;
    token: string;
    minAmountMicro: bigint;
  }): Promise<TransferReceipt | null>;
  getBlockNumber(): Promise<bigint>;
  /** Current token balance of an address, in smallest units. */
  getTokenBalance(params: { address: string; token: string }): Promise<bigint>;
}

export type SignMessage = (message: string) => Promise<string>;

export interface WalletPort {
  address: string;
  signMessage: SignMessage;
  sendTransfer(req: TransferRequest): Promise<{ txHash: string }>;
}
