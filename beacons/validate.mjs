#!/usr/bin/env node
// Billy Muse BEACON PACK validator (Dec 12, 2026).
// Parses every emitted file in ./dist and asserts, against registry.json
// (and price.json, which must itself match registry.json):
//   1. every price attached to a product equals the registry price
//   2. the wallet address is identical in every file that carries one
//   3. no file claims revenue above $0 confirmed
//   4. TEST payment evidence always carries the TEST label
// Plain node stdlib. Exit 1 on any failure.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(here, 'dist');
const reg = JSON.parse(fs.readFileSync(path.join(here, 'registry.json'), 'utf8'));
const WALLET = reg.payment.wallet;
const PRICE = Object.fromEntries(reg.products.map((p) => [p.id, p.price_usd]));
const FIRST_STEP = Object.fromEntries(reg.products.map((p) => [p.id, p.first_step_usd]));
// keys used inside tier/price maps that are not product ids
const KEYMAP = {
  quick: 'oracle_quick', standard: 'oracle_standard', deep: 'oracle_deep',
  basic: 'payout_lookup_basic', with_refusal_history: 'payout_lookup_full',
  shield_check: 'shield_check', policy_check: 'policy_check',
};

let filesChecked = 0, pricesChecked = 0, walletsChecked = 0, revenueChecks = 0, testLabelChecks = 0;
const failures = [];
const fail = (file, msg) => failures.push(`${file}: ${msg}`);
const eq = (a, b) => Math.abs(a - b) < 1e-9;

function checkPrice(file, productId, value, what) {
  if (!(productId in PRICE)) { fail(file, `${what}: unknown product id "${productId}"`); return; }
  pricesChecked++;
  if (typeof value !== 'number' || !eq(value, PRICE[productId])) {
    fail(file, `${what}: price for ${productId} is ${value}, registry says ${PRICE[productId]}`);
  }
}

function walk(file, node, ctx = '') {
  if (Array.isArray(node)) { node.forEach((v, i) => walk(file, v, `${ctx}[${i}]`)); return; }
  if (node && typeof node === 'object') {
    const pid = node.product_id ?? (node.id && (node.id in PRICE || node.id in KEYMAP) ? node.id : undefined);
    if (pid && typeof node.price_usd === 'number') checkPrice(file, KEYMAP[pid] ?? pid, node.price_usd, ctx || 'root');
    if (pid && typeof node.first_step_usd === 'number') {
      pricesChecked++;
      const rp = KEYMAP[pid] ?? pid;
      if (!eq(node.first_step_usd, FIRST_STEP[rp])) fail(file, `${ctx}: first_step for ${rp} is ${node.first_step_usd}, registry says ${FIRST_STEP[rp]}`);
    }
    for (const [k, v] of Object.entries(node)) {
      if ((k === 'prices' || k === 'prices_usd' || k === 'x-prices-usd') && v && typeof v === 'object' && !Array.isArray(v)) {
        for (const [pk, pv] of Object.entries(v)) {
          if (typeof pv === 'number') checkPrice(file, KEYMAP[pk] ?? pk, pv, `${ctx}.${k}`);
        }
      }
      if (/revenue/i.test(k) && typeof v === 'number') {
        revenueChecks++;
        if (v !== 0) fail(file, `${ctx}.${k}: revenue claim ${v} exceeds confirmed $0`);
      }
      if (k === 'entries' && Array.isArray(v) && ctx.includes('test_payment_evidence')) {
        for (const e of v) {
          testLabelChecks++;
          if (e.label !== 'TEST' || e.kind !== 'TEST') fail(file, `TEST evidence entry ${e.id} missing TEST label`);
        }
      }
      walk(file, v, ctx ? `${ctx}.${k}` : k);
    }
  }
}

const names = fs.readdirSync(dist).sort();
const texts = {};
for (const name of names) {
  const raw = fs.readFileSync(path.join(dist, name), 'utf8');
  texts[name] = raw;
  filesChecked++;
  // wallet identity: every standalone 0x<40 hex> token must be Billy's wallet
  for (const m of raw.matchAll(/0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/g)) {
    walletsChecked++;
    if (m[0] !== WALLET) fail(name, `wallet mismatch: found ${m[0]}, registry wallet is ${WALLET}`);
  }
  if (name.endsWith('.json')) {
    let obj;
    try { obj = JSON.parse(raw); } catch (e) { fail(name, `JSON parse failed: ${e.message}`); continue; }
    walk(name, obj);
  }
}

// price.json must mirror registry exactly, product by product
try {
  const pj = JSON.parse(texts['price.json']);
  for (const p of pj.products) checkPrice('price.json', p.id, p.price_usd, 'price-feed');
  if (pj.products.length !== reg.products.length) fail('price.json', `has ${pj.products.length} products, registry has ${reg.products.length}`);
} catch (e) { fail('price.json', `unreadable: ${e.message}`); }

// text files: each product line must carry the registry price
const money = (n) => `$${n.toFixed(2)}`;
for (const name of ['llms.txt', 'agents.txt']) {
  for (const p of reg.products) {
    const line = (texts[name] || '').split('\n').find((l) => l.includes(p.id));
    pricesChecked++;
    if (!line) { fail(name, `no line for product ${p.id}`); continue; }
    if (!line.includes(money(p.price_usd))) fail(name, `line for ${p.id} does not show registry price ${money(p.price_usd)}: ${line.trim()}`);
  }
}

// TEST labelling in text surfaces
for (const name of ['llms.txt', 'agents.txt', 'proof.json']) {
  if (/payment/i.test(texts[name] || '') && /evidence/i.test(texts[name] || '')) {
    testLabelChecks++;
    if (!/TEST/.test(texts[name])) fail(name, 'mentions payment evidence without the TEST label');
  }
}
testLabelChecks++;
if (JSON.parse(texts['proof.json']).test_payment_evidence.label !== 'TEST') fail('proof.json', 'test_payment_evidence.label is not TEST');
revenueChecks++;
if (JSON.parse(texts['proof.json']).revenue_confirmed_usd !== 0) fail('proof.json', 'revenue_confirmed_usd is not 0');
if (!/Revenue confirmed: \$0\.00/.test(texts['llms.txt'])) { revenueChecks++; fail('llms.txt', 'does not state Revenue confirmed: $0.00'); }

console.log(JSON.stringify({
  files_checked: filesChecked,
  prices_checked: pricesChecked,
  wallet_occurrences_checked: walletsChecked,
  revenue_checks: revenueChecks,
  test_label_checks: testLabelChecks,
  failures: failures.length,
}, null, 2));
if (failures.length) { console.log('FAILURES:'); failures.forEach((f) => console.log(' - ' + f)); process.exit(1); }
console.log('VALIDATION PASSED');
