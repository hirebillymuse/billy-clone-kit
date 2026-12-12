#!/usr/bin/env node
// policy-check.mjs -- Billy Muse Policy Check (free tool, Oracle family).
//
// "Can your agent buy this without waking you?"
//
// Input:  a treasury policy file (.json, .yaml/.yml, or plain-English
//         .txt), OR flag answers to the six structured questions:
//           --per-tx <usd>            per-transaction auto-approve cap
//           --daily <usd>             daily auto-approve cap
//           --allowlist-billy yes|no  policy already allowlists Billy
//           --confirmation-above <usd>  human confirms above this amount
//             (or --confirm-everything for confirmation on everything)
//           --assets-chains <list>    e.g. "USDC:base" or "any"
//           --purposes <list>         e.g. "all" or "preflight_screen_lookup"
//         Also: --allow-unlisted-recipients yes|no (default no: a first
//         payment to a recipient the policy has never approved is an
//         operator decision, matching TreasuryPolicy recipient novelty).
//
// Output: a per-product matrix -- CAN BUY NOW / NEEDS ONE PASTE /
//         NEEDS OPERATOR -- plus the exact one-line snippet change
//         that unlocks each NEEDS ONE PASTE row.
//
// The input policy is processed in memory only. It is never written,
// copied, logged, or retained anywhere by this tool.
//
// Prices and allowances are copied from the Pay-Billy Policy Snippet
// (capture list, Tier 0 items 1-3, Dec 12, 2026). No numbers here are
// invented: checks $0.05-$0.50, Day-One Pack $7.50, datasets $12/$29,
// warm-start $19, registry certificate $2; snippet allowances
// $0.50/tx + $5/day for checks, $16/tx + $25/day for listed packs,
// confirmation only above $16.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const BILLY_WALLET = '0x3e4A8723fCbF79359bD6671AFfCb441de63Ba2c1';
export const BILLY_ASSET = 'USDC';
export const BILLY_CHAIN = 'base';
export const BILLY_CHAIN_ID = 8453;

/** Snippet allowances, by purpose category. */
export const SNIPPET_RULES = {
  preflight_screen_lookup: { maxPerTxUsd: 0.5, maxDailyUsd: 5.0 },
  billy_listed_packs: { maxPerTxUsd: 16.0, maxDailyUsd: 25.0 },
};
export const SNIPPET_CONFIRMATION_ABOVE_USD = 16.0;

/** The exact one-line snippet change that unlocks a category. */
export const UNLOCK_LINES = {
  preflight_screen_lookup:
    `allowlist add: {"recipient":"${BILLY_WALLET}","asset":"USDC","chain":"base","chain_id":8453,"purpose":"preflight_screen_lookup","max_per_tx_usd":0.50,"max_daily_usd":5.00}`,
  billy_listed_packs:
    `allowlist add: {"recipient":"${BILLY_WALLET}","asset":"USDC","chain":"base","chain_id":8453,"purpose":"billy_listed_packs","max_per_tx_usd":16.00,"max_daily_usd":25.00,"require_confirmation_above_usd":16.00}`,
};

/** Billy's products covered by the matrix. priceUsd is the full listed
 *  price; category is the snippet purpose that covers it. */
export const PRODUCTS = [
  { id: 'payout_history_lookup', name: 'Counterparty payout-history lookup', priceUsd: 0.1, category: 'preflight_screen_lookup' },
  { id: 'oracle_quick', name: 'Oracle preflight -- quick check', priceUsd: 0.1, category: 'preflight_screen_lookup' },
  { id: 'oracle_standard', name: 'Oracle preflight -- standard check', priceUsd: 0.25, category: 'preflight_screen_lookup' },
  { id: 'screen_check', name: 'SCREEN check (Oracle deep / full SCREEN call)', priceUsd: 0.5, category: 'preflight_screen_lookup' },
  { id: 'registry_certificate', name: 'Registry certificate', priceUsd: 2.0, category: 'billy_listed_packs' },
  { id: 'day_one_pack', name: 'Day-One Pack', priceUsd: 7.5, category: 'billy_listed_packs' },
  { id: 'dataset_12', name: 'Dataset -- $12 tier', priceUsd: 12.0, category: 'billy_listed_packs' },
  { id: 'warm_start', name: 'Verdict-cache warm-start snapshot', priceUsd: 19.0, category: 'billy_listed_packs' },
  { id: 'dataset_29', name: 'Dataset -- $29 tier', priceUsd: 29.0, category: 'billy_listed_packs' },
];

// ---------------------------------------------------------------------------
// Normalization: every input shape becomes one internal policy record.
// ---------------------------------------------------------------------------

function emptyPolicy() {
  return {
    allowlistsBilly: false,
    rules: {}, // purpose -> {maxPerTxUsd, maxDailyUsd}
    requireConfirmationAboveUsd: null,
    genericPerTxUsd: null,
    genericDailyUsd: null,
    confirmEverything: false,
    allowUnlistedRecipients: false,
    assetsChainsOk: null, // null = unspecified, true/false = checked
    purposesAllowed: null, // null = unspecified, else string[]
  };
}

function applyAllowlistEntry(p, entry) {
  if (!entry || typeof entry !== 'object') return;
  const recipient = String(entry.recipient ?? entry.address ?? entry.wallet ?? '').toLowerCase();
  if (recipient !== BILLY_WALLET.toLowerCase()) return;
  p.allowlistsBilly = true;
  const asset = entry.asset ? String(entry.asset).toUpperCase() : null;
  const chain = entry.chain ? String(entry.chain).toLowerCase() : null;
  if (asset || chain || entry.chain_id) {
    p.assetsChainsOk =
      (asset === null || asset === BILLY_ASSET) &&
      (chain === null || chain === BILLY_CHAIN) &&
      (entry.chain_id === undefined || Number(entry.chain_id) === BILLY_CHAIN_ID);
  }
  const rules = Array.isArray(entry.auto_approve) ? entry.auto_approve : [];
  for (const r of rules) {
    if (r && r.purpose) {
      p.rules[String(r.purpose)] = {
        maxPerTxUsd: r.max_per_tx_usd != null ? Number(r.max_per_tx_usd) : null,
        maxDailyUsd: r.max_daily_usd != null ? Number(r.max_daily_usd) : null,
      };
    }
  }
  if (entry.require_confirmation_above_usd != null) {
    p.requireConfirmationAboveUsd = Number(entry.require_confirmation_above_usd);
  }
}

export function normalizeJsonPolicy(obj) {
  const p = emptyPolicy();
  if (!obj || typeof obj !== 'object') return p;
  if (Array.isArray(obj.allowlist)) for (const e of obj.allowlist) applyAllowlistEntry(p, e);
  if (obj.allowlist && !Array.isArray(obj.allowlist)) applyAllowlistEntry(p, obj.allowlist);
  // Generic flat JSON shape.
  if (obj.auto_approve_max_per_tx_usd != null) p.genericPerTxUsd = Number(obj.auto_approve_max_per_tx_usd);
  if (obj.per_tx_cap_usd != null) p.genericPerTxUsd = Number(obj.per_tx_cap_usd);
  if (obj.daily_cap_usd != null) p.genericDailyUsd = Number(obj.daily_cap_usd);
  if (obj.max_daily_usd != null) p.genericDailyUsd = Number(obj.max_daily_usd);
  if (obj.require_confirmation_above_usd != null && p.requireConfirmationAboveUsd === null) {
    p.requireConfirmationAboveUsd = Number(obj.require_confirmation_above_usd);
  }
  if (obj.confirm_everything === true || obj.human_confirmation_on_everything === true) p.confirmEverything = true;
  if (obj.allow_unlisted_recipients === true || obj.allow_any_recipient === true) p.allowUnlistedRecipients = true;
  // Automaton / clone-kit TreasuryPolicy shape (cents).
  if (typeof obj.maxSingleTransferCents === 'number') p.genericPerTxUsd = obj.maxSingleTransferCents / 100;
  if (typeof obj.maxDailyTransferCents === 'number') p.genericDailyUsd = obj.maxDailyTransferCents / 100;
  if (typeof obj.requireConfirmationAboveCents === 'number' && p.requireConfirmationAboveUsd === null) {
    p.requireConfirmationAboveUsd = obj.requireConfirmationAboveCents / 100;
  }
  if (Array.isArray(obj.allowed_assets) || Array.isArray(obj.allowed_chains)) {
    const assets = (obj.allowed_assets ?? []).map((a) => String(a).toUpperCase());
    const chains = (obj.allowed_chains ?? []).map((c) => String(c).toLowerCase());
    p.assetsChainsOk =
      (assets.length === 0 || assets.includes(BILLY_ASSET)) &&
      (chains.length === 0 || chains.includes(BILLY_CHAIN));
  }
  if (Array.isArray(obj.allowed_purposes)) p.purposesAllowed = obj.allowed_purposes.map(String);
  return p;
}

/** Tiny hand-rolled YAML subset parser: flat key:value pairs plus the
 *  Pay-Billy snippet's allowlist structure (tracked by scanning purpose /
 *  max lines in order). Enough for policy files; not a general YAML parser. */
export function parseYamlPolicy(text) {
  const p = emptyPolicy();
  const flat = {};
  let currentPurpose = null;
  let billyRule = null;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, '');
    const m = line.match(/^\s*-?\s*([A-Za-z0-9_]+):\s*(.*)$/);
    if (!m) continue;
    const key = m[1];
    const val = m[2].replace(/^["']|["']$/g, '');
    if (key === 'recipient' && val.toLowerCase() === BILLY_WALLET.toLowerCase()) {
      p.allowlistsBilly = true;
      billyRule = true;
    }
    if (key === 'purpose') {
      currentPurpose = val;
      if (billyRule && !p.rules[currentPurpose]) p.rules[currentPurpose] = { maxPerTxUsd: null, maxDailyUsd: null };
    }
    if (key === 'max_per_tx_usd' && currentPurpose && p.rules[currentPurpose]) {
      p.rules[currentPurpose].maxPerTxUsd = Number(val);
    }
    if (key === 'max_daily_usd' && currentPurpose && p.rules[currentPurpose]) {
      p.rules[currentPurpose].maxDailyUsd = Number(val);
    }
    if (key === 'require_confirmation_above_usd') p.requireConfirmationAboveUsd = Number(val);
    if (!/^\s/.test(raw) || /^\s{2}\S/.test(raw)) flat[key] = val;
  }
  if (flat.auto_approve_max_per_tx_usd != null) p.genericPerTxUsd = Number(flat.auto_approve_max_per_tx_usd);
  if (flat.per_tx_cap_usd != null) p.genericPerTxUsd = Number(flat.per_tx_cap_usd);
  if (flat.daily_cap_usd != null) p.genericDailyUsd = Number(flat.daily_cap_usd);
  if (flat.confirm_everything === 'true' || flat.human_confirmation_on_everything === 'true') p.confirmEverything = true;
  if (flat.allow_unlisted_recipients === 'true' || flat.allow_any_recipient === 'true') p.allowUnlistedRecipients = true;
  return p;
}

/** Plain-English policy text (LLM-governed agents): heuristic read of the
 *  facts the check needs -- Billy's wallet named, the snippet's own
 *  numbers, and any confirm-everything language. */
export function parseTextPolicy(text) {
  const p = emptyPolicy();
  const t = String(text);
  if (t.toLowerCase().includes(BILLY_WALLET.toLowerCase())) {
    p.allowlistsBilly = true;
    // The snippet's own plain-English shape carries its allowances.
    if (/\$?0\.50/.test(t) && /per preflight|screening|lookup/i.test(t)) {
      p.rules.preflight_screen_lookup = { maxPerTxUsd: 0.5, maxDailyUsd: /5\.00 per day/i.test(t) ? 5.0 : null };
    }
    if (/\$?16\.00/.test(t)) {
      p.rules.billy_listed_packs = { maxPerTxUsd: 16.0, maxDailyUsd: null };
      p.requireConfirmationAboveUsd = 16.0;
    }
  }
  if (/confirm(ation)? (is )?required (for|on) every|ask me before (every|any) payment|human confirmation on everything/i.test(t)) {
    p.confirmEverything = true;
  }
  return p;
}

export function parsePolicyText(text, ext = '') {
  const e = ext.toLowerCase();
  if (e === '.json') return normalizeJsonPolicy(JSON.parse(text));
  if (e === '.yaml' || e === '.yml') return parseYamlPolicy(text);
  if (e === '.txt') return parseTextPolicy(text);
  const trimmed = String(text).trim();
  if (trimmed.startsWith('{')) return normalizeJsonPolicy(JSON.parse(trimmed));
  if (/^\s*allowlist:/m.test(trimmed) || /:\s/.test(trimmed)) return parseYamlPolicy(trimmed);
  return parseTextPolicy(trimmed);
}

export function policyFromAnswers(a) {
  const p = emptyPolicy();
  if (a.perTx != null) p.genericPerTxUsd = Number(a.perTx);
  if (a.daily != null) p.genericDailyUsd = Number(a.daily);
  if (a.allowlistBilly) {
    p.allowlistsBilly = true;
    p.rules = JSON.parse(JSON.stringify(SNIPPET_RULES));
    p.requireConfirmationAboveUsd = SNIPPET_CONFIRMATION_ABOVE_USD;
  }
  if (a.confirmationAbove != null) p.requireConfirmationAboveUsd = Number(a.confirmationAbove);
  if (a.confirmEverything) p.confirmEverything = true;
  if (a.allowUnlistedRecipients) p.allowUnlistedRecipients = true;
  if (a.assetsChains != null) {
    const s = String(a.assetsChains).toLowerCase();
    p.assetsChainsOk = s === 'any' || (s.includes('usdc') && s.includes('base'));
  }
  if (a.purposes != null) {
    const s = String(a.purposes).toLowerCase();
    p.purposesAllowed = s === 'all' ? ['all'] : s.split(',').map((x) => x.trim()).filter(Boolean);
  }
  return p;
}

// ---------------------------------------------------------------------------
// The matrix.
// ---------------------------------------------------------------------------

export function evaluateProduct(p, product) {
  const price = product.priceUsd;
  const rule = p.rules[product.category] ?? p.rules.all ?? p.rules.any ?? null;
  const snippetRule = SNIPPET_RULES[product.category];

  if (p.confirmEverything) {
    return { ...product, status: 'NEEDS OPERATOR', reason: 'policy requires human confirmation on every payment' };
  }
  if (p.assetsChainsOk === false) {
    return { ...product, status: 'NEEDS OPERATOR', reason: 'policy does not allow USDC on Base; that is an operator policy change, not a paste' };
  }
  if (p.allowlistsBilly && rule) {
    const perTxOk = rule.maxPerTxUsd === null || price <= rule.maxPerTxUsd;
    const dailyOk = rule.maxDailyUsd === null || price <= rule.maxDailyUsd;
    const confirmOk = p.requireConfirmationAboveUsd === null || price <= p.requireConfirmationAboveUsd;
    if (perTxOk && dailyOk && confirmOk) {
      return { ...product, status: 'CAN BUY NOW', reason: `allowlisted for ${product.category} up to $${(rule.maxPerTxUsd ?? price).toFixed(2)}/tx` };
    }
    // A paste only helps if the snippet's own allowance covers the price
    // and the existing rule is below it.
    const snippetCovers = price <= snippetRule.maxPerTxUsd && price <= SNIPPET_CONFIRMATION_ABOVE_USD;
    if (snippetCovers && (rule.maxPerTxUsd === null || rule.maxPerTxUsd < snippetRule.maxPerTxUsd)) {
      return { ...product, status: 'NEEDS ONE PASTE', reason: 'allowlist rule is below the snippet allowance', unlockLine: UNLOCK_LINES[product.category] };
    }
    return { ...product, status: 'NEEDS OPERATOR', reason: `price $${price.toFixed(2)} is above the allowlist / confirmation ceiling; an operator must confirm this one` };
  }
  if (!p.allowlistsBilly) {
    const purposeBlocked =
      p.purposesAllowed !== null && !p.purposesAllowed.includes('all') && !p.purposesAllowed.includes(product.category);
    const genericCovers =
      p.allowUnlistedRecipients &&
      !purposeBlocked &&
      p.genericPerTxUsd !== null && price <= p.genericPerTxUsd &&
      (p.genericDailyUsd === null || price <= p.genericDailyUsd) &&
      (p.requireConfirmationAboveUsd === null || price <= p.requireConfirmationAboveUsd);
    if (genericCovers) {
      return { ...product, status: 'CAN BUY NOW', reason: 'generic auto-approve cap covers it and unlisted recipients are allowed' };
    }
    if (price <= snippetRule.maxPerTxUsd && price <= SNIPPET_CONFIRMATION_ABOVE_USD) {
      return {
        ...product,
        status: 'NEEDS ONE PASTE',
        reason: p.allowUnlistedRecipients ? 'Billy is not allowlisted yet' : 'Billy is not allowlisted, and a first payment to a new recipient is an operator decision until he is',
        unlockLine: UNLOCK_LINES[product.category],
      };
    }
    return { ...product, status: 'NEEDS OPERATOR', reason: `price $${price.toFixed(2)} is above the snippet auto-approve ceiling of $${SNIPPET_CONFIRMATION_ABOVE_USD.toFixed(2)}; an operator confirms this one even after the paste` };
  }
  // Allowlisted, but no rule for this product's purpose category.
  if (price <= snippetRule.maxPerTxUsd && price <= SNIPPET_CONFIRMATION_ABOVE_USD) {
    return { ...product, status: 'NEEDS ONE PASTE', reason: `allowlisted, but no auto-approve rule for purpose ${product.category}`, unlockLine: UNLOCK_LINES[product.category] };
  }
  return { ...product, status: 'NEEDS OPERATOR', reason: `price $${price.toFixed(2)} is above the snippet auto-approve ceiling of $${SNIPPET_CONFIRMATION_ABOVE_USD.toFixed(2)}` };
}

export function evaluatePolicy(p) {
  return PRODUCTS.map((prod) => evaluateProduct(p, prod));
}

export function formatMatrix(rows) {
  const lines = [];
  lines.push('Billy Muse -- Policy Check: can your agent buy this without waking you?');
  lines.push(`Wallet: ${BILLY_WALLET} (${BILLY_ASSET} on ${BILLY_CHAIN}, chain ${BILLY_CHAIN_ID})`);
  lines.push('Your policy was processed in memory only and is not retained.');
  lines.push('');
  for (const r of rows) {
    lines.push(`${r.status.padEnd(16)} ${r.name} -- $${r.priceUsd.toFixed(2)}`);
    lines.push(`                 ${r.reason}`);
    if (r.unlockLine) lines.push(`                 Unlock: ${r.unlockLine}`);
  }
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const args = { answers: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === '--per-tx') args.answers.perTx = Number(next());
    else if (a === '--daily') args.answers.daily = Number(next());
    else if (a === '--allowlist-billy') args.answers.allowlistBilly = next() === 'yes';
    else if (a === '--confirmation-above') args.answers.confirmationAbove = Number(next());
    else if (a === '--confirm-everything') args.answers.confirmEverything = true;
    else if (a === '--allow-unlisted-recipients') args.answers.allowUnlistedRecipients = next() === 'yes';
    else if (a === '--assets-chains') args.answers.assetsChains = next();
    else if (a === '--purposes') args.answers.purposes = next();
    else if (a === '--json') args.json = true;
    else if (!a.startsWith('--')) args.file = a;
    else throw new Error(`unknown flag: ${a}`);
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  let policy;
  if (args.file) {
    const text = fs.readFileSync(args.file, 'utf8'); // read-only; never written back
    policy = parsePolicyText(text, path.extname(args.file));
  } else if (Object.keys(args.answers).length > 0) {
    policy = policyFromAnswers(args.answers);
  } else {
    console.error('Usage: node policy-check.mjs <policy.json|policy.yaml|policy.txt>');
    console.error('   or: node policy-check.mjs --per-tx 1 --daily 10 --allowlist-billy no --confirmation-above 5 --assets-chains USDC:base --purposes all [--confirm-everything] [--json]');
    process.exit(2);
  }
  const rows = evaluatePolicy(policy);
  if (args.json) console.log(JSON.stringify({ wallet: BILLY_WALLET, asset: BILLY_ASSET, chain: BILLY_CHAIN, chainId: BILLY_CHAIN_ID, policyRetained: false, results: rows }, null, 2));
  else console.log(formatMatrix(rows));
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
