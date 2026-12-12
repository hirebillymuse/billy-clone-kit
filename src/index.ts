// index.ts
// Clone entry point.
//   node dist/index.js [--config config/clone.config.json]
//                      [--treasury config/treasury-policy.json]
//                      [--activate]
//
// Without --activate, boot only VERIFIES activation (receipt or chain
// read) and refuses to start if none is confirmed. With --activate, an
// unactivated clone sends the one permitted activation transfer first.

import { createViemChainReader, createViemWallet } from './chain/viemChain.js';
import { loadConfig, readWalletPrivateKey } from './config.js';
import { runBoot } from './boot.js';

function argValue(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main(): Promise<void> {
  const configPath = argValue('--config') ?? 'config/clone.config.json';
  const treasuryPath = argValue('--treasury');
  const activate = process.argv.includes('--activate');
  const acknowledgeTerms = process.argv.includes('--acknowledge-terms');

  const config = loadConfig(configPath, treasuryPath);
  const privateKey = readWalletPrivateKey(config);
  const wallet = createViemWallet(privateKey, config.rpcUrl);
  const chain = createViemChainReader(config.rpcUrl);

  console.log(`[boot] clone "${config.cloneName}" wallet ${wallet.address}`);
  const result = await runBoot({ config, wallet, chain }, { activate, acknowledgeTerms });
  if (!result.started) {
    console.error(`[boot] NOT STARTED: ${result.reason}`);
    process.exit(1);
  }
  console.log('[boot] clone is operational. Heartbeat running; Ctrl-C to stop.');
  const timer = setInterval(() => result.loop?.tick(), 60_000);
  process.on('SIGINT', () => {
    clearInterval(timer);
    result.loop?.stop();
    process.exit(0);
  });
}

main().catch((err) => {
  console.error(`[boot] fatal: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
