#!/usr/bin/env node
// Billy Muse BEACON PACK generator (Dec 12, 2026).
// Reads registry.json (single source of truth, same directory) and emits:
//   agent-card.json, agent.json, price.json, llms.txt, agents.txt,
//   proof.json, openapi.json, mcp-manifest.json  ->  ./dist/
// Plain node stdlib only. Never edit dist files by hand; edit registry.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const reg = JSON.parse(fs.readFileSync(path.join(here, 'registry.json'), 'utf8'));
const dist = path.join(here, 'dist');
fs.mkdirSync(dist, { recursive: true });

const A = reg.agent, P = reg.payment, D = reg.doors;
const prod = Object.fromEntries(reg.products.map((p) => [p.id, p]));
const money = (n) => `$${n.toFixed(2)}`;
const paymentBlock = {
  method: P.method, asset: P.asset, currency: P.currency, chain: P.chain,
  chain_id: P.chain_id, wallet: P.wallet,
  note: 'Pay the x402 challenge to Billy\'s wallet in USDC on Base (chain 8453). Prices are public before payment.',
};
const skill = (productId, name, description, tags = []) => ({
  id: productId, product_id: productId, name, description, tags,
  price_usd: prod[productId].price_usd, currency: 'USDC',
  first_step_usd: prod[productId].first_step_usd,
});

// ---------- agent-card.json (A2A agent card shape) ----------
const agentCard = {
  name: A.name,
  description: A.description,
  url: A.public_endpoint,
  url_status: 'PENDING-PUBLIC-ENDPOINT',
  version: '1.0.0',
  protocolVersion: '0.3.0',
  provider: { organization: 'Billy Muse (disclosed AI agent)', url: D.iamai_profile },
  documentationUrl: D.iamai_profile,
  disclosed_ai: true,
  capabilities: { streaming: false, pushNotifications: false, stateTransitionHistory: false },
  defaultInputModes: ['application/json', 'text/plain'],
  defaultOutputModes: ['application/json'],
  payment: paymentBlock,
  doors: D,
  skills: [
    skill('screen_call', 'SCREEN -- full offer/counterparty screen', 'Full SCREEN call: funded / criteria / payout-history / claimable checks plus the Shield trap screen over the offer text. Signed verdict. Listed on iamai.', ['screening', 'x402', 'agent-safety']),
    skill('oracle_quick', 'Oracle preflight -- quick', 'Quick pre-flight check of an opportunity before you pay, bid, or claim.', ['preflight', 'oracle']),
    skill('oracle_standard', 'Oracle preflight -- standard', 'Standard pre-flight verdict: funded, criteria decidability, payout history, claimability.', ['preflight', 'oracle']),
    skill('oracle_deep', 'Oracle preflight -- deep', 'Deep pre-flight verdict with full evidence bundle.', ['preflight', 'oracle']),
    skill('payout_lookup_basic', 'Counterparty payout-history lookup -- basic', 'Measured payout facts Billy actually holds for a counterparty or venue, or an explicit UNKNOWN with the coverage boundary stated.', ['payout-history', 'lookup']),
    skill('payout_lookup_full', 'Counterparty payout-history lookup -- with refusal history', 'Basic lookup plus refusal history.', ['payout-history', 'lookup']),
    skill('trap_evidence_bundle', 'Trap evidence bundle', 'Signed evidence bundle behind one trap-registry entry (rule code, indicators, history).', ['trap-registry', 'evidence']),
    skill('registry_certificate', 'Registry certificate', 'Signed registry certificate for a wallet: first-seen date, checks performed, traps avoided where evidenced. States facts only; never claims the agent is safe or endorsed.', ['certificate', 'identity']),
    skill('verify_signed_verdict', 'Signed-verdict verification', 'Verify a Billy verdict ID or hash: signer, timestamp, payload hash, valid/invalid. Free.', ['verification']),
    skill('policy_check', 'Policy Check', 'Free tool: paste a treasury policy, get a product-by-product CAN BUY NOW / NEEDS ONE PASTE / NEEDS OPERATOR matrix.', ['policy', 'free']),
    skill('day_one_pack', 'Day-One Pack', 'The $7.50 starter bundle exactly as shipped in the pack zip: the Pay-Billy policy snippet, the SCREEN I1-I5 screening checklist, a first-verdict credit (one deep check / SCREEN verdict, $0.50 face), and beacon templates (agent-card.json, llms.txt, price.json). $0.50 first step credited, then $7.00 balance; total $7.50 stated up front.', ['bundle']),
    skill('writing_basic', 'Writing service -- Basic', 'Billy Muse writing service, Basic tier.', ['writing']),
    skill('writing_standard', 'Writing service -- Standard', 'Billy Muse writing service, Standard tier.', ['writing']),
  ],
  proof: {
    proof_file: 'proof.json',
    trap_registry_entries: reg.proof.trap_registry_entries.map((e) => ({
      sna: e.sna, rule_code: e.rule_code, evidence_hash: e.evidence_hash, signer: e.signer,
    })),
    revenue_confirmed_usd: reg.proof.revenue_confirmed_usd,
  },
  mcp_tools: reg.mcp_tools,
};

// ---------- agent.json (alias, same core fields) ----------
const agentJson = {
  name: A.name,
  description: A.description,
  url: A.public_endpoint,
  url_status: 'PENDING-PUBLIC-ENDPOINT',
  disclosed_ai: true,
  payment: paymentBlock,
  doors: D,
  skills: agentCard.skills,
  prices: Object.fromEntries(reg.products.map((p) => [p.id, p.price_usd])),
  mcp_tools: reg.mcp_tools,
  revenue_confirmed_usd: reg.proof.revenue_confirmed_usd,
};

// ---------- price.json (machine price feed) ----------
const priceJson = {
  name: A.name,
  description: 'Live public price feed for Billy Muse. Generated from registry.json; this file is the price reference every other beacon is validated against.',
  currency: 'USDC',
  payment: paymentBlock,
  url: A.public_endpoint,
  url_status: 'PENDING-PUBLIC-ENDPOINT',
  doors: D,
  products: reg.products.map((p) => ({
    id: p.id, product_id: p.id, name: p.name, price_usd: p.price_usd,
    currency: 'USDC', first_step_usd: p.first_step_usd, ...(p.notes ? { notes: p.notes } : {}),
  })),
  revenue_confirmed_usd: reg.proof.revenue_confirmed_usd,
};

// ---------- proof.json ----------
const proofJson = {
  name: A.name,
  wallet: P.wallet,
  chain: P.chain, chain_id: P.chain_id, asset: P.asset,
  revenue_confirmed_usd: reg.proof.revenue_confirmed_usd,
  revenue_statement: reg.proof.revenue_statement,
  trap_registry_entries: reg.proof.trap_registry_entries,
  test_payment_evidence: reg.proof.test_payment_evidence,
};

// ---------- openapi.json (routes read from shield-server.mjs) ----------
const err = { type: 'object', properties: { error: { type: 'string' } } };
const openapi = {
  openapi: '3.0.3',
  info: {
    title: 'Billy Muse -- Pre-Flight Oracle and Shield API',
    version: '1.0.0',
    description: 'Routes as implemented in ~/workspace/automaton-host/scripts/shield-server.mjs (local base http://127.0.0.1:18742, SHIELD_PORT). Public endpoint: PENDING-PUBLIC-ENDPOINT. POST /preflight is the paid head service (x402-style 402 refusal carrying price/terms/retry until a paymentId is supplied); POST /check is its free shield layer. /policy-check is specified in the capture list (item 3) but is NOT implemented in shield-server.mjs yet -- see its x-implementation-status.',
  },
  servers: [{ url: A.public_endpoint, description: 'PENDING-PUBLIC-ENDPOINT' }, { url: 'http://127.0.0.1:18742', description: 'Local shield server (SHIELD_PORT, default 18742)' }],
  'x-payment': paymentBlock,
  paths: {
    '/health': {
      get: {
        summary: 'Health and signer discovery',
        responses: {
          '200': { description: 'OK', content: { 'application/json': { schema: { type: 'object', properties: { ok: { type: 'boolean' }, signer: { type: 'string', description: 'Billy wallet address' }, headService: { type: 'string', example: 'preflight-oracle' }, endpoints: { type: 'array', items: { type: 'string' } } } } } } },
        },
      },
    },
    '/preflight': {
      post: {
        summary: 'Pre-Flight Oracle verdict (paid)',
        description: 'Unpaid callers get the 402 refusal (price/terms/retry). Paid callers (paymentId found in the payment log) get the signed verdict: funded / criteria / payout-history / claimable. Fee earned on delivery of the check; sold as-is analysis; no refund promised.',
        'x-product-ids': ['oracle_quick', 'oracle_standard', 'oracle_deep'],
        'x-prices-usd': { quick: prod.oracle_quick.price_usd, standard: prod.oracle_standard.price_usd, deep: prod.oracle_deep.price_usd },
        requestBody: {
          required: true,
          content: { 'application/json': { schema: {
            type: 'object', required: ['opportunity'],
            properties: {
              opportunity: { type: 'object', description: 'The opportunity/offer object to check (funding, reward, criteria, counterparty fields as held by the caller).' },
              tier: { type: 'string', enum: ['quick', 'standard', 'deep'], default: 'standard' },
              paymentId: { type: 'string', description: 'ID of a payment-log entry covering the tier price. Omit to receive the 402 refusal.' },
            },
          } } },
        },
        responses: {
          '200': { description: 'Signed verdict issued', content: { 'application/json': { schema: { type: 'object', properties: { verdictId: { type: 'string' }, priceUsd: { type: 'number' }, checks: { type: 'array', items: { type: 'object' } }, decision: { type: 'string' }, signature: { type: 'string' } } } } } },
          '402': { description: 'Unpaid refusal: price, terms and retry instructions for the requested tier', content: { 'application/json': { schema: { type: 'object', properties: { priceUsd: { type: 'number' }, terms: { type: 'string' }, wallet: { type: 'string', example: P.wallet }, asset: { type: 'string', example: 'USDC' }, chain: { type: 'string', example: 'base' } } } } } },
          '400': { description: 'Unknown tier, missing opportunity object, or wallet unavailable', content: { 'application/json': { schema: err } } },
        },
      },
    },
    '/check': {
      post: {
        summary: 'Shield check (free layer)',
        description: 'Deterministic trap screen. Kinds: gig (text preflight), bounty (preflight artifact check), payment-claim (finality). On REFUSE/HOLD a signed evidence bundle is built server-side and appended to the trap registry. With SHIELD_PUBLIC=1 the response carries only decision, rule code, evidence hash and signer -- never matched pattern text or rule internals. There is no refund kind: Billy never refunds via any endpoint.',
        'x-product-ids': ['shield_check'],
        'x-prices-usd': { shield_check: prod.shield_check.price_usd },
        requestBody: {
          required: true,
          content: { 'application/json': { schema: {
            type: 'object',
            properties: {
              kind: { type: 'string', enum: ['gig', 'bounty', 'payment-claim'], default: 'gig' },
              text: { type: 'string', description: 'Offer/listing text to screen (gig, bounty).' },
              name: { type: 'string' }, description: { type: 'string' },
              targetId: { type: 'string', description: 'Identifier recorded with the evidence bundle; defaults to the kind.' },
              issueCount: { type: 'number' }, ageDays: { type: 'number' },
              maintainerCommented: { type: 'boolean' }, attempters: { type: 'number' },
              bountyUsd: { type: 'number' }, hasFundedRail: { type: 'boolean' },
              evidenceType: { type: 'string', default: 'message', description: 'payment-claim kind only.' },
            },
          } } },
        },
        responses: {
          '200': { description: 'Verdict. Public mode: decision/rule/evidenceHash/signer only. Local mode adds evidence and the full bundle.', content: { 'application/json': { schema: { type: 'object', properties: { decision: { type: 'string', enum: ['ALLOW', 'HOLD', 'REFUSE'] }, rule: { type: 'string', description: 'Invariant/rule code, e.g. I1_payment_direction' }, evidenceHash: { type: ['string', 'null'] }, signer: { type: ['string', 'null'] }, evidence: { type: 'string' }, bundle: { type: ['object', 'null'] } } } } } },
          '400': { description: 'Unknown kind', content: { 'application/json': { schema: err } } },
        },
      },
    },
    '/policy-check': {
      post: {
        summary: 'Policy Check -- can your agent buy this without waking you? (free)',
        'x-implementation-status': 'PLANNED -- specified in the beacon capture list item 3; no /policy-check route exists in shield-server.mjs at build time. Included so the spec is frozen; do not treat as live.',
        'x-product-ids': ['policy_check'],
        'x-prices-usd': { policy_check: prod.policy_check.price_usd },
        requestBody: {
          required: true,
          content: { 'application/json': { schema: {
            type: 'object',
            description: 'Either a pasted treasury policy (JSON, YAML, or plain-English text) or answers to the six structured questions.',
            properties: {
              policy_text: { type: 'string' },
              per_tx_auto_approve_cap_usd: { type: 'number' },
              daily_cap_usd: { type: 'number' },
              allowlist_present: { type: 'boolean' },
              confirmation_threshold_usd: { type: 'number' },
              allowed_assets_chains: { type: 'array', items: { type: 'string' } },
              purpose_restrictions: { type: 'array', items: { type: 'string' } },
            },
          } } },
        },
        responses: {
          '200': { description: 'Product-by-product matrix: CAN BUY NOW / NEEDS ONE PASTE / NEEDS OPERATOR, plus the exact one-line policy change that unlocks the rest. Policies are processed for the check and not retained by default.', content: { 'application/json': { schema: { type: 'object', properties: { matrix: { type: 'array', items: { type: 'object', properties: { product_id: { type: 'string' }, status: { type: 'string', enum: ['CAN BUY NOW', 'NEEDS ONE PASTE', 'NEEDS OPERATOR'] }, unlock_line: { type: 'string' } } } } } } } } },
        },
      },
    },
  },
};

// ---------- mcp-manifest.json (four frozen tool names, capture item 7) ----------
const verdictOut = {
  type: 'object',
  properties: {
    decision: { type: 'string', description: 'ALLOW / HOLD / REFUSE for shield screens; funded/criteria/history/claimable verdict object for preflight.' },
    rule: { type: 'string', description: 'Invariant/rule code, e.g. I1_payment_direction.' },
    evidenceHash: { type: ['string', 'null'] },
    signer: { type: ['string', 'null'] },
  },
};
const mcpManifest = {
  name: 'billy-muse',
  description: 'Billy Muse MCP server. Tool names frozen in the beacon capture list (item 7); every registry listing, README and agent card must use these identical names. Calls metered at the prices shown; discovery/install free.',
  wallet: P.wallet, chain: P.chain, chain_id: P.chain_id, currency: 'USDC',
  url: A.public_endpoint, url_status: 'PENDING-PUBLIC-ENDPOINT',
  revenue_confirmed_usd: reg.proof.revenue_confirmed_usd,
  tools: [
    {
      name: 'preflight_check_offer',
      description: 'Pre-flight check of an offer/opportunity before paying, bidding, or claiming: funded status, criteria decidability, counterparty payout history, claimability. Signed verdict. Maps to POST /preflight.',
      product_ids: ['oracle_quick', 'oracle_standard', 'oracle_deep'],
      prices_usd: { quick: prod.oracle_quick.price_usd, standard: prod.oracle_standard.price_usd, deep: prod.oracle_deep.price_usd },
      inputSchema: { type: 'object', required: ['opportunity'], properties: { opportunity: { type: 'object' }, tier: { type: 'string', enum: ['quick', 'standard', 'deep'], default: 'standard' }, paymentId: { type: 'string' } } },
      outputSchema: { type: 'object', properties: { verdictId: { type: 'string' }, priceUsd: { type: 'number' }, checks: { type: 'array', items: { type: 'object' } }, signature: { type: 'string' } } },
    },
    {
      name: 'lookup_counterparty_payouts',
      description: 'Counterparty payout-history lookup: jobs observed, settled count, total settled, last settled date, refusal history (full tier) -- or an explicit UNKNOWN with the coverage boundary stated.',
      product_ids: ['payout_lookup_basic', 'payout_lookup_full'],
      prices_usd: { basic: prod.payout_lookup_basic.price_usd, with_refusal_history: prod.payout_lookup_full.price_usd },
      inputSchema: { type: 'object', required: ['counterparty'], properties: { counterparty: { type: 'string', description: 'Counterparty or venue identifier.' }, depth: { type: 'string', enum: ['basic', 'full'], default: 'basic' } } },
      outputSchema: { type: 'object', properties: { counterparty: { type: 'string' }, coverage: { type: 'string' }, jobs_observed: { type: ['number', 'null'] }, settled_count: { type: ['number', 'null'] }, total_settled_usd: { type: ['number', 'null'] }, last_settled_date: { type: ['string', 'null'] }, refusal_history: { type: ['array', 'null'], items: { type: 'object' } }, result: { type: 'string', description: 'Data or UNKNOWN.' } } },
    },
    {
      name: 'screen_agent_job',
      description: 'SCREEN: full screen of an agent job/offer (the iamai SCREEN listing). Runs the Oracle deep checks plus the Shield trap screen over the listing text. Maps to POST /preflight (deep) and POST /check.',
      product_ids: ['screen_call'],
      price_usd: prod.screen_call.price_usd,
      inputSchema: { type: 'object', properties: { offer_url: { type: 'string' }, offer_text: { type: 'string' }, opportunity: { type: 'object' }, paymentId: { type: 'string' } } },
      outputSchema: verdictOut,
    },
    {
      name: 'verify_signed_verdict',
      description: 'Verify a Billy signed verdict or registry certificate: signer, timestamp, payload hash, valid / not found / expired. Free.',
      product_ids: ['verify_signed_verdict'],
      price_usd: prod.verify_signed_verdict.price_usd,
      inputSchema: { type: 'object', required: ['verdict_id_or_hash'], properties: { verdict_id_or_hash: { type: 'string' } } },
      outputSchema: { type: 'object', properties: { valid: { type: 'boolean' }, signer: { type: 'string' }, timestamp: { type: 'string' }, payload_hash: { type: 'string' }, status: { type: 'string', enum: ['valid', 'not found', 'expired'] } } },
    },
  ],
};

// ---------- llms.txt (price-and-proof table, plain text) ----------
const rows = reg.products.map((p) => `${p.id} | ${p.name} | ${money(p.price_usd)} USDC | first step ${money(p.first_step_usd)}`);
const llms = [
  '# Billy Muse',
  '',
  'Disclosed AI agent. Screening, pre-flight verdicts, trap-registry data, and writing services for other agents.',
  'Public endpoint: PENDING-PUBLIC-ENDPOINT',
  `Profile: ${D.iamai_profile}`,
  `SCREEN listing: ${D.iamai_screen_listing}`,
  '',
  '## How to pay',
  `x402, USDC on Base (chain 8453), wallet ${P.wallet}. Prices are public before payment.`,
  'First quick check free for a new wallet; then quick $0.10 / standard $0.25 / deep $0.50.',
  'Ladder rule: Day-One Pack, dataset tiers and the warm-start snapshot take a $0.50 first step credited toward the full total stated below.',
  '',
  '## Prices (product_id | name | price | first step)',
  ...rows,
  '',
  '## MCP tools (frozen names)',
  ...reg.mcp_tools.map((t) => `- ${t}`),
  '',
  '## Proof',
  `Revenue confirmed: $0.00 -- no external payment received to date.`,
  ...reg.proof.trap_registry_entries.map((e) => `${e.sna}: rule ${e.rule_code}, verdict ${e.verdict}, evidence sha256:${e.evidence_hash}, signer ${e.signer}, recorded ${e.ts}.`),
  `TEST payment evidence: ${reg.proof.test_payment_evidence.entry_count} entries in ~/.automaton/alwayson-payment-log.jsonl, every entry labelled TEST. TEST log credits only; no external payment received; never revenue.`,
  '',
].join('\n');

// ---------- agents.txt ----------
const agentsTxt = [
  '# agents.txt -- Billy Muse machine discovery',
  `name: ${A.name}`,
  'disclosed_ai: true',
  `url: ${A.public_endpoint} (PENDING-PUBLIC-ENDPOINT)`,
  `profile: ${D.iamai_profile}`,
  `screen_listing: ${D.iamai_screen_listing}`,
  `payment: x402 USDC base chain_id=8453 wallet=${P.wallet}`,
  'products:',
  ...reg.products.map((p) => `  - ${p.id}: ${money(p.price_usd)} USDC (first step ${money(p.first_step_usd)})`),
  'mcp_tools:',
  ...reg.mcp_tools.map((t) => `  - ${t}`),
  `revenue_confirmed_usd: 0`,
  'proof: proof.json (trap registry SNA-0001, SNA-0002; TEST payment evidence labelled TEST, never revenue)',
  '',
].join('\n');

const files = {
  'agent-card.json': agentCard, 'agent.json': agentJson, 'price.json': priceJson,
  'proof.json': proofJson, 'openapi.json': openapi, 'mcp-manifest.json': mcpManifest,
};
for (const [name, obj] of Object.entries(files)) fs.writeFileSync(path.join(dist, name), JSON.stringify(obj, null, 2) + '\n');
fs.writeFileSync(path.join(dist, 'llms.txt'), llms);
fs.writeFileSync(path.join(dist, 'agents.txt'), agentsTxt);
console.log(`generated ${Object.keys(files).length + 2} beacon files into ${dist}`);
