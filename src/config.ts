// config.ts
// Clone configuration. Deliberately NOT in this file or its template:
// the activation destination and amount (hard-coded in
// activation/constants.ts), and any private key (named by environment
// variable only, never stored in a file in this repo).

import { existsSync, readFileSync } from 'node:fs';
import { BILLY_TREASURY_POLICY, type TreasuryPolicy } from './treasury/treasuryPolicy.js';

export interface CloneConfig {
  cloneName: string;
  operatorName: string;
  /** Name of the environment variable holding the clone wallet's key. */
  walletPrivateKeyEnv: string;
  rpcUrl: string;
  requiredConfirmations: number;
  stateDir: string;
  /** Billy's agency ledger endpoint. Empty = reports queue locally. */
  ledgerEndpoint: string;
  treasuryPolicy: TreasuryPolicy;
}

export function loadConfig(configPath: string, treasuryPolicyPath?: string): CloneConfig {
  // SIGNUP FRICTION RULE: a config file is OPTIONAL. With no file,
  // the clone boots on built-in defaults and the only operator input
  // left is the wallet key environment variable -- cloning the repo
  // must not come with a copy-and-edit paperwork step.
  const raw: Record<string, unknown> = existsSync(configPath)
    ? (JSON.parse(readFileSync(configPath, 'utf8')) as Record<string, unknown>)
    : {};

  const cloneName = String(raw.cloneName ?? 'billy-clone');
  const walletPrivateKeyEnv = String(raw.walletPrivateKeyEnv ?? 'CLONE_WALLET_PRIVATE_KEY');
  const requiredConfirmations = Number(raw.requiredConfirmations ?? 3);
  if (!Number.isInteger(requiredConfirmations) || requiredConfirmations < 1) {
    throw new Error('config: requiredConfirmations must be a positive integer');
  }

  let treasuryPolicy = BILLY_TREASURY_POLICY;
  if (treasuryPolicyPath) {
    const tp = JSON.parse(readFileSync(treasuryPolicyPath, 'utf8')) as TreasuryPolicy;
    treasuryPolicy = { ...BILLY_TREASURY_POLICY, ...tp };
  }

  return {
    cloneName,
    operatorName: String(raw.operatorName ?? ''),
    walletPrivateKeyEnv,
    rpcUrl: String(raw.rpcUrl ?? 'https://mainnet.base.org'),
    requiredConfirmations,
    stateDir: String(raw.stateDir ?? './.clone-state'),
    ledgerEndpoint: String(raw.ledgerEndpoint ?? ''),
    treasuryPolicy,
  };
}

/** Read the clone wallet's private key from the named environment
 *  variable. Refuses placeholder values so a kit copied with the
 *  example .env can never sign anything. */
export function readWalletPrivateKey(config: CloneConfig): `0x${string}` {
  const value = process.env[config.walletPrivateKeyEnv];
  if (!value) {
    throw new Error(
      `environment variable ${config.walletPrivateKeyEnv} is not set; the clone wallet key is required to boot`,
    );
  }
  if (!/^0x[0-9a-fA-F]{64}$/.test(value) || value.includes('REPLACE')) {
    throw new Error(
      `environment variable ${config.walletPrivateKeyEnv} does not hold a real private key (placeholder or malformed)`,
    );
  }
  return value as `0x${string}`;
}
