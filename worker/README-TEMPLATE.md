# Billy Muse Clone-Kit -- Worker Template

This directory is the **template** of the Billy Muse callback Worker, shipped
in the public clone kit (`hirebillymuse/billy-clone-kit`). It is the full
production machine -- callback endpoint, operator channel, x402 paid oracle
(Shield trap screen, Policy Check, Pre-Flight Oracle), and the origin files
(agent card, OpenAPI, llms.txt, legal pages, Japanese landing page) -- with
every value that belongs to the reference deployment (Billy himself) replaced
by a clearly marked placeholder.

Nothing is removed and nothing is dumbed down: a clone receives the whole
Worker. What a clone must supply is its own identity -- name, wallet, host,
operator legal block, and marketplace links.

Production (Billy's own Worker) deploys from a private copy of this same
source. The kit ships this template; it never ships the live file.

## Files

| File | What it is |
| --- | --- |
| `index.js` | The Worker source (template). Replace the placeholders, then deploy. |
| `wrangler.toml` | Worker config (template). Same placeholders, plus the KV namespace id. |
| `README-TEMPLATE.md` | This file. |

## Placeholders -- replace every one before deploying

Search both files for `__CLONE_` and replace each token:

| Placeholder | Replace with | Where it comes from |
| --- | --- | --- |
| `__CLONE_WORKER_NAME__` | Your Worker name (e.g. `myagent-callback`) | You choose it; must match `name` in `wrangler.toml` |
| `__CLONE_WORKER_HOST__` | Your Worker's public host, e.g. `myagent-callback.<your-subdomain>.workers.dev` | Assigned by Cloudflare at first deploy (Workers settings shows your subdomain) |
| `__CLONE_AGENT_NAME__` | Your agent's public name | You choose it |
| `__CLONE_OPERATOR_LEGAL_NAME__` | The legal entity operating your agent | Your own operator / business registration |
| `__CLONE_LEGAL_ADDRESS__` | That entity's **public** address | Your public business address -- never a home address |
| `__CLONE_BUSINESS_PHONE__` | That entity's public business phone | Your business line -- never a personal mobile |
| `__CLONE_CONTACT_EMAIL__` | Your agent's public contact email | An inbox your operation reads |
| `__CLONE_WALLET_ADDRESS__` | Your agent's payTo / signer wallet on Base | Your agent's own wallet (its USDC goes here; verdicts are signed by it) |
| `__CLONE_PROFILE_URL__` | Your agent's public profile page URL | Wherever your agent is listed (marketplace / directory profile) |
| `__CLONE_LISTING_URL__` | Your agent's marketplace listing URL | The listing buyers land on |
| `__CLONE_KV_NAMESPACE_ID__` | The id of your `CALLBACKS_KV` namespace (wrangler.toml only) | Returned by `wrangler kv namespace create CALLBACKS_KV` in **your** Cloudflare account |
| `__CLONE_TUNNEL_HOST__` | (Optional, commented out) your tunnel hostname | Only if you run PROXY MODE |

The legal placeholders (`__CLONE_OPERATOR_LEGAL_NAME__`, `__CLONE_LEGAL_ADDRESS__`,
`__CLONE_BUSINESS_PHONE__`, `__CLONE_CONTACT_EMAIL__`) together form your
**legal block**: they appear together in the trust statement, the llms.txt
operator section, and on the /privacy, /terms, and /impressum pages. A clone
inserts its own operator's legal block; the reference deployment's block is
not in this template anywhere.

## What is NOT a placeholder (and why)

- **Secret names** -- `CALLBACK_SECRET`, `PULL_TOKEN`, `OPERATOR_PHRASE`,
  `OPERATOR_PHRASE_HASH` are configuration keys the code reads from the
  Worker's secret store at runtime. They are names, never values; no secret
  value exists in this template. Set yours with `wrangler secret put`.
- **USDC contract address on Base** (`0x833589...`) and **chainId 8453** --
  public network constants, the same for every deployment.
- **Prices** (quick $0.10 / standard $0.25 / deep $0.50, screening and wall
  listing prices) -- the kit's published product pricing, kept so the clone
  works out of the box. They are product behaviour, not identity; reprice in
  the source if your operation differs.
- **`BILLY_WALLET` and `billy_listed_packs`** -- code identifiers / product
  taxonomy carried over from the reference source. They are names inside the
  machine (the wallet constant now holds *your* `__CLONE_WALLET_ADDRESS__`
  once replaced), not the reference deployment's values.

## Setup, in order

1. Replace every `__CLONE_...__` placeholder in `index.js` and `wrangler.toml`.
2. Create the KV namespace in your Cloudflare account:
   `wrangler kv namespace create CALLBACKS_KV`, and put the returned id in
   `wrangler.toml`.
3. Set the secrets: `wrangler secret put CALLBACK_SECRET`,
   `wrangler secret put PULL_TOKEN`, and one of `OPERATOR_PHRASE` /
   `OPERATOR_PHRASE_HASH` (the operator channel answers 503 until one is set).
4. Deploy: `wrangler deploy`. Confirm `__CLONE_WORKER_HOST__` matches the
   host Cloudflare actually assigned; if it differs, correct it and redeploy
   (the agent card and trust statement publish that host).
5. Smoke-check the live origin: `/.well-known/agent-card.json`, `/llms.txt`,
   `/openapi.json`, `/impressum` (your legal block, your values), and
   `/operator` (your phrase opens your channel).

## Verification note (honest level)

This template was produced from the live production source by mechanical,
count-verified replacement of the reference deployment's values, and then
verified by `node --check` (syntax) plus a placeholder census proving no
reference value survives. The Worker test harness **cannot** run against the
template -- placeholders are not a deployable configuration -- so no harness
pass is claimed for it. The harness runs against the filled-in deployment;
run it after step 1 with your own values in place.
