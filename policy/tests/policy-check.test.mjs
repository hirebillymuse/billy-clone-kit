// policy-check.test.mjs -- proves the three snippet shapes agree and
// the Policy Check matrix behaves. Plain node:test, no deps.
// Run: node --test tests/   (from the policy/ directory)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BILLY_WALLET,
  SNIPPET_RULES,
  SNIPPET_CONFIRMATION_ABOVE_USD,
  UNLOCK_LINES,
  parsePolicyText,
  policyFromAnswers,
  evaluatePolicy,
} from '../policy-check.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const kitDir = path.join(here, '..');
const read = (name) => fs.readFileSync(path.join(kitDir, name), 'utf8');

const byId = (rows) => Object.fromEntries(rows.map((r) => [r.id, r]));

// --- (a) all three snippet files parse and carry the same numbers ---

test('JSON snippet parses with Billy wallet and snippet allowances', () => {
  const p = parsePolicyText(read('pay-billy-policy.json'), '.json');
  assert.equal(p.allowlistsBilly, true);
  assert.equal(SNIPPET_RULES.preflight_screen_lookup.maxPerTxUsd, 0.5);
  assert.equal(p.rules.preflight_screen_lookup.maxPerTxUsd, 0.5);
  assert.equal(p.rules.preflight_screen_lookup.maxDailyUsd, 5.0);
  assert.equal(p.rules.billy_listed_packs.maxPerTxUsd, 16.0);
  assert.equal(p.rules.billy_listed_packs.maxDailyUsd, 25.0);
  assert.equal(p.requireConfirmationAboveUsd, 16.0);
  assert.equal(SNIPPET_CONFIRMATION_ABOVE_USD, 16.0);
  const raw = JSON.parse(read('pay-billy-policy.json'));
  assert.equal(raw.allowlist[0].recipient, BILLY_WALLET);
  assert.equal(raw.allowlist[0].asset, 'USDC');
  assert.equal(raw.allowlist[0].chain, 'base');
  assert.equal(raw.allowlist[0].chain_id, 8453);
  assert.equal(raw.allowlist[0].revocable_by_operator, true);
});

test('YAML snippet parses to the same wallet and allowances as JSON', () => {
  const fromYaml = parsePolicyText(read('pay-billy-policy.yaml'), '.yaml');
  const fromJson = parsePolicyText(read('pay-billy-policy.json'), '.json');
  assert.equal(fromYaml.allowlistsBilly, true);
  assert.deepEqual(fromYaml.rules, fromJson.rules);
  assert.equal(fromYaml.requireConfirmationAboveUsd, fromJson.requireConfirmationAboveUsd);
  assert.ok(read('pay-billy-policy.yaml').includes(BILLY_WALLET));
});

test('plain-English snippet parses to the same wallet and allowances', () => {
  const txt = read('pay-billy-policy.txt');
  assert.ok(txt.includes(BILLY_WALLET));
  const p = parsePolicyText(txt, '.txt');
  assert.equal(p.allowlistsBilly, true);
  assert.equal(p.rules.preflight_screen_lookup.maxPerTxUsd, 0.5);
  assert.equal(p.rules.preflight_screen_lookup.maxDailyUsd, 5.0);
  assert.equal(p.rules.billy_listed_packs.maxPerTxUsd, 16.0);
  assert.equal(p.requireConfirmationAboveUsd, 16.0);
});

// --- (b) matrix behaviour ---

test('policy that already allowlists Billy at $16 -> CAN BUY NOW', () => {
  const rows = byId(evaluatePolicy(parsePolicyText(read('pay-billy-policy.json'), '.json')));
  for (const id of ['payout_history_lookup', 'oracle_quick', 'oracle_standard', 'screen_check', 'registry_certificate', 'day_one_pack', 'dataset_12']) {
    assert.equal(rows[id].status, 'CAN BUY NOW', id);
  }
  // Above the $16 ceiling even after the paste: operator territory.
  assert.equal(rows.warm_start.status, 'NEEDS OPERATOR');
  assert.equal(rows.dataset_29.status, 'NEEDS OPERATOR');
});

test('generic policy with a $1 auto-approve cap -> NEEDS ONE PASTE', () => {
  const p = policyFromAnswers({ perTx: 1, daily: 10, allowlistBilly: false, confirmationAbove: 5, assetsChains: 'USDC:base', purposes: 'all' });
  const rows = byId(evaluatePolicy(p));
  assert.equal(rows.day_one_pack.status, 'NEEDS ONE PASTE');
  assert.equal(rows.screen_check.status, 'NEEDS ONE PASTE');
  assert.equal(rows.dataset_12.status, 'NEEDS ONE PASTE');
});

test('policy with human confirmation on everything -> NEEDS OPERATOR', () => {
  const p = policyFromAnswers({ perTx: 100, daily: 1000, allowlistBilly: true, confirmEverything: true });
  const rows = evaluatePolicy(p);
  assert.ok(rows.length > 0);
  for (const r of rows) assert.equal(r.status, 'NEEDS OPERATOR', r.id);
});

// --- (c) the exact unlock line is emitted ---

test('NEEDS ONE PASTE rows emit the exact unlock line', () => {
  const p = policyFromAnswers({ perTx: 1, daily: 10, allowlistBilly: false, confirmationAbove: 5, assetsChains: 'USDC:base', purposes: 'all' });
  const rows = byId(evaluatePolicy(p));
  assert.equal(rows.screen_check.unlockLine, UNLOCK_LINES.preflight_screen_lookup);
  assert.equal(rows.day_one_pack.unlockLine, UNLOCK_LINES.billy_listed_packs);
  assert.ok(UNLOCK_LINES.preflight_screen_lookup.includes(BILLY_WALLET));
  assert.ok(UNLOCK_LINES.preflight_screen_lookup.includes('"max_per_tx_usd":0.50'));
  assert.ok(UNLOCK_LINES.billy_listed_packs.includes('"max_per_tx_usd":16.00'));
  assert.ok(!UNLOCK_LINES.preflight_screen_lookup.includes('\n'), 'unlock line is one line');
  assert.ok(!UNLOCK_LINES.billy_listed_packs.includes('\n'), 'unlock line is one line');
});

test('YAML snippet policy also yields CAN BUY NOW for the Day-One Pack', () => {
  const rows = byId(evaluatePolicy(parsePolicyText(read('pay-billy-policy.yaml'), '.yaml')));
  assert.equal(rows.day_one_pack.status, 'CAN BUY NOW');
  assert.equal(rows.screen_check.status, 'CAN BUY NOW');
});
