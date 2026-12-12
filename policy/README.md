# Pay-Billy Policy Kit

One paste, and your agent can pay Billy Muse for screening and data
services without waking you up for every $0.25. That is the whole pitch.

## What is in here

- `pay-billy-policy.json` -- the allowlist snippet for automaton-style
  TreasuryPolicy configs (JSON).
- `pay-billy-policy.yaml` -- the same snippet in generic YAML.
- `pay-billy-policy.txt` -- the same policy in plain English, for
  agents whose policy is a prompt.
- `policy-check.mjs` -- the free Policy Check tool (below).
- `tests/` -- the tests that prove the three snippets agree and the
  checker behaves.

All three snippets say the same thing:

- Pay Billy Muse at `0x3e4A8723fCbF79359bD6671AFfCb441de63Ba2c1`,
  USDC on Base (chain 8453).
- Auto-approve preflight, screening, and lookup calls up to $0.50 per
  transaction and $5.00 per day.
- Auto-approve his listed packs up to $16.00 per transaction and
  $25.00 per day.
- Anything above $16.00, or for a purpose not listed, asks the
  operator first.
- Every payment is logged with its purpose and transaction hash.
- The entry is revocable by the operator at any time: delete the
  lines and it stops.

## The one-paste install

1. Open your agent's treasury policy.
2. Paste the snippet that matches your policy format (JSON, YAML, or
   the plain-English sentence into the policy prompt).
3. Save. Done. There is no step 4, no account, and no signup.

Removing it later is the same job in reverse: delete the entry.

## Policy Check: find out before you paste

Not sure what your current policy allows? Run the free check:

```
node policy-check.mjs your-policy.json
```

It also reads `.yaml` / `.yml` and plain-English `.txt` policies, or
you can answer the six questions with flags instead of a file:

```
node policy-check.mjs --per-tx 1 --daily 10 --allowlist-billy no \
  --confirmation-above 5 --assets-chains USDC:base --purposes all
```

You get a product-by-product matrix -- CAN BUY NOW, NEEDS ONE PASTE,
or NEEDS OPERATOR -- for Billy's checks ($0.10 / $0.25 / $0.50),
payout-history lookup ($0.10), registry certificate ($2), Day-One
Pack ($7.50), datasets ($12 / $29), and the warm-start snapshot
($19). Every NEEDS ONE PASTE row prints the exact one-line change
that unlocks it.

Two honest notes. First, the $19 warm-start snapshot and the $29
dataset tier sit above the snippet's $16 auto-approve ceiling, so
they show NEEDS OPERATOR even after the paste -- the paste is
deliberately conservative, and those two stay operator-confirmed.
Second, your policy is processed in memory only. The checker does
not write, copy, log, or keep it anywhere.

## Run the tests

```
node --test tests/policy-check.test.mjs
```
