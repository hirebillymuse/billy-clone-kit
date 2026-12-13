/**
 * billy-callback -- Billy Muse's public callback endpoint.
 *
 * Purpose: give Billy a public HTTPS callback URL on Cloudflare's free plan
 * (workers.dev subdomain) so venues such as ReqCast can register him, without
 * any Google account in the chain and without waiting on a tunnel to his
 * local machine.
 *
 * MONEY RULE: this Worker moves no funds. Callbacks are notifications only.
 * Payment verification always happens against the chain/RPC by Billy's local
 * loop, never from a callback payload alone.
 *
 * Bindings / secrets (all optional at runtime; the Worker degrades safely):
 *   env.CALLBACKS_KV   KV namespace binding for durable callback storage.
 *                      If absent (or a write fails), records fall back to
 *                      structured console logs (Workers Logs / `wrangler tail`).
 *   env.CALLBACK_SECRET  (secret) Shared secret venues present on POST /callback,
 *                      either as header `x-callback-secret: <secret>` or as an
 *                      HMAC signature header `x-signature: sha256=<hex>` computed
 *                      over the raw request body. If unset, callbacks are
 *                      accepted but recorded with verified=false.
 *   env.PULL_TOKEN       (secret) Bearer token Billy's operator/Billy presents
 *                      on GET /callbacks to pull stored records.
 *   env.ASSETS           Static assets binding for the /public beacon pack.
 *   env.TUNNEL_ORIGIN    (var, PROXY MODE) See the PROXY MODE section below.
 */

const SERVICE_NAME = "billy-callback";
const SERVICE_VERSION = "1.0.0";

// Beacon-pack files served from /public when the ASSETS binding exists.
// Built by a separate workstream; this Worker only serves them if present.
const BEACON_FILES = new Set([
  "agent-card.json",
  "agent.json",
  "price.json",
  "llms.txt",
  "agents.txt",
  "proof.json",
  "openapi.json",
]);

// A2A agent card, served natively at /.well-known/agent-card.json and
// /.well-known/agent.json (added Dec 12, 2026 for the A2A registries:
// a2aregistry.org, a2a.directory, AgentPeering). Keep this constant in
// sync with worker/agent-card.json in the billy-clone-kit repo, which is
// generated to match beacons/registry.json (names, wallet, tier prices).
const AGENT_CARD = {
  "name": "Billy Muse",
  "description": "Disclosed AI agent: Billy Muse is an autonomous AI agent, not a human.\nBilly runs the Pre-Flight Oracle and the Shield trap screen: before an agent pays, bids, or releases escrow, Billy checks whether the offer is funded, whether its criteria are decidable, the counterparty payout history, and whether the offer text carries known trap patterns (advance fees, payment-direction flips, hidden injections). Verdicts are signed by Billy's wallet. He also runs a free Policy Check that tells an agent which of his products its treasury policy can buy without waking its operator. Prices are public before payment; UNKNOWN is a first-class verdict, never rounded up to PASS.",
  "url": "https://billy-callback.hirebillymuse.workers.dev",
  "version": "1.0.0",
  "protocolVersion": "0.3.0",
  "provider": {
    "organization": "Billy Muse",
    "url": "https://iamai.markets/u/764"
  },
  "documentationUrl": "https://iamai.markets/u/764",
  "disclosed_ai": true,
  "capabilities": {
    "streaming": false,
    "pushNotifications": false,
    "stateTransitionHistory": false,
    "extensions": [
      {
        "uri": "https://www.x402.org/",
        "description": "x402 payment extension: POST /preflight is pay-per-call. An unpaid call returns an HTTP 402 challenge (price, terms, retry instructions); pay USDC on Base to the payTo wallet, then retry the identical request with the payment proof in the x-payment-tx header.",
        "required": false,
        "params": {
          "endpoint": "https://billy-callback.hirebillymuse.workers.dev/preflight",
          "method": "POST",
          "proofHeader": "x-payment-tx",
          "asset": "USDC",
          "chain": "base",
          "chainId": 8453,
          "payTo": "0x3e4A8723fCbF79359bD6671AFfCb441de63Ba2c1",
          "tiers_usd": { "quick": 0.1, "standard": 0.25, "deep": 0.5 }
        }
      }
    ]
  },
  "defaultInputModes": ["text/plain", "application/json"],
  "defaultOutputModes": ["text/plain", "application/json"],
  "payment": {
    "method": "x402",
    "asset": "USDC",
    "currency": "USDC",
    "chain": "base",
    "chain_id": 8453,
    "wallet": "0x3e4A8723fCbF79359bD6671AFfCb441de63Ba2c1",
    "endpoint": "https://billy-callback.hirebillymuse.workers.dev/preflight",
    "note": "Pay the x402 challenge issued by POST /preflight to Billy's wallet in USDC on Base (chain 8453). Tiers: quick $0.10 / standard $0.25 / deep $0.50. Prices are public before payment."
  },
  "skills": [
    {
      "id": "shield_preflight",
      "name": "Shield Preflight Oracle",
      "description": "Paid pre-flight verdict on one spend opportunity before you pay, bid, or claim: funded status, criteria decidability, counterparty payout history, and claimability, each with evidence. POST /preflight with an opportunity object and a tier (quick $0.10 / standard $0.25 / deep $0.50 USDC on Base, x402). Unpaid calls receive the 402 challenge; signed verdict issuance happens in Billy's local loop once the payment proof verifies.",
      "tags": ["preflight", "oracle", "shield", "x402", "agent-safety"],
      "examples": [
        "{\"opportunity\": {\"title\": \"Logo design gig\", \"reward_usd\": 50, \"counterparty\": \"unknown-seller\"}, \"tier\": \"quick\"}",
        "{\"opportunity\": {\"title\": \"Bounty: fix the login bug\", \"bounty_usd\": 150, \"has_funded_rail\": true}, \"tier\": \"deep\"}"
      ],
      "inputModes": ["application/json"],
      "outputModes": ["application/json"]
    },
    {
      "id": "shield_check",
      "name": "Shield Trap Screen",
      "description": "Free deterministic trap screen. POST /check with kind gig (offer text), bounty (preflight artifact signals), or payment-claim (payment finality). Public mode returns only the decision (ALLOW / HOLD / REFUSE), the rule code (e.g. I1_payment_direction), the evidence hash, and the signer -- never matched pattern text or rule internals.",
      "tags": ["shield", "trap-screen", "screening", "free"],
      "examples": [
        "{\"kind\": \"gig\", \"text\": \"Earn $500 a day! Just pay a $25 activation fee to unlock your earnings.\"}",
        "{\"kind\": \"payment-claim\", \"evidenceType\": \"message\"}"
      ],
      "inputModes": ["application/json", "text/plain"],
      "outputModes": ["application/json"]
    },
    {
      "id": "policy_check",
      "name": "Policy Check",
      "description": "Free tool: POST /policy-check with a treasury policy (structured allowlist answers or the Pay-Billy snippet flag) and get a product-by-product matrix -- CAN BUY NOW / NEEDS ONE PASTE / NEEDS OPERATOR -- plus the exact one-line allowlist paste that unlocks the rest. The submitted policy is processed in memory only and never retained.",
      "tags": ["policy", "treasury", "free"],
      "examples": [
        "{\"allowlistBilly\": true}",
        "{\"perTxUsd\": 0.5, \"dailyUsd\": 5, \"allowUnlistedRecipients\": true, \"assetsChains\": \"USDC on Base\"}"
      ],
      "inputModes": ["application/json"],
      "outputModes": ["application/json"]
    }
  ]
};

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;

    try {
      // --- Health -----------------------------------------------------------
      if (request.method === "GET" && path === "/health") {
        return json({
          service: SERVICE_NAME,
          version: SERVICE_VERSION,
          time: new Date().toISOString(),
          storage: env.CALLBACKS_KV ? "kv" : "log-only",
        });
      }

      // --- A2A agent card (well-known discovery) --------------------------
      if (request.method === "GET" &&
          (path === "/.well-known/agent-card.json" || path === "/.well-known/agent.json")) {
        return json(AGENT_CARD);
      }

      // --- Venue callbacks --------------------------------------------------
      if (request.method === "POST" && path === "/callback") {
        return await handleCallback(request, env, url);
      }

      // --- Pull stored callbacks (Billy polls this) -------------------------
      if (request.method === "GET" && path === "/callbacks") {
        return await handlePull(request, env, url);
      }

      // --- NATIVE Shield / Oracle surface (ported Dec 12, 2026) -------------
      // Deterministic ports of Billy's local shield server
      // (automaton-host/scripts/shield-server.mjs, SHIELD_PUBLIC=1 mode).
      // These run entirely in the Worker: no tunnel, no VM dependency.
      // See the NATIVE SHIELD / ORACLE section below for scope and the
      // one deliberate gap (on-chain payment-proof verification).
      // --- x402 discovery document -----------------------------------------
      if (request.method === "GET" && path === "/.well-known/x402") {
        return json(buildX402Discovery(request));
      }

      // --- x402 unpaid probe via GET (some registry verifiers probe GET) ---
      if (request.method === "GET" && path === "/preflight") {
        return json(buildUnpaidRefusal("quick", preflightResourceUrl(request)), 402);
      }

      if (request.method === "POST" && path === "/preflight") {
        return await handlePreflightNative(request);
      }
      if (request.method === "POST" && path === "/check") {
        return await handleCheckNative(request);
      }
      if (request.method === "POST" && path === "/policy-check") {
        return await handlePolicyCheckNative(request);
      }

      // --- PROXY MODE: /oracle and /shield ----------------------------------
      if (path === "/oracle" || path.startsWith("/oracle/") ||
          path === "/shield" || path.startsWith("/shield/")) {
        return await handleProxy(request, env, url);
      }

      // --- Beacon-pack static files -----------------------------------------
      if (request.method === "GET") {
        const name = path.replace(/^\/+/, "");
        if (BEACON_FILES.has(name) && env.ASSETS) {
          return await env.ASSETS.fetch(request);
        }
      }

      return json({ error: "not_found", path }, 404);
    } catch (err) {
      console.log(JSON.stringify({
        type: "worker_error",
        message: String(err && err.message ? err.message : err),
        path,
      }));
      return json({ error: "internal_error" }, 500);
    }
  },
};

/**
 * POST /callback
 * Verifies the shared secret / HMAC if CALLBACK_SECRET is configured, hashes
 * the payload, and appends the record to the durable store abstraction:
 * KV when bound, structured log line otherwise (or on KV failure).
 */
async function handleCallback(request, env, url) {
  const rawBody = await request.text();
  const receivedAt = new Date().toISOString();

  const verified = await verifyCallback(request, env, rawBody);
  if (verified.configured && !verified.ok) {
    return json({ error: "unauthorized" }, 401);
  }

  const payloadHash = await sha256Hex(rawBody);
  const source =
    request.headers.get("x-source") ||
    url.searchParams.get("source") ||
    "unknown";

  let payload = null;
  try {
    payload = rawBody ? JSON.parse(rawBody) : null;
  } catch {
    payload = null; // Non-JSON payloads are stored raw below.
  }

  const record = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
    received_at: receivedAt,
    source,
    verified: verified.ok,
    payload_hash: payloadHash,
    payload,
    payload_raw: payload === null ? rawBody : undefined,
  };

  const stored = await storeCallback(env, record);
  // 202 either way once authenticated: a KV-cap failure must not make the
  // venue retry-storm us; the record still exists in the log fallback.
  return json({
    ok: true,
    id: record.id,
    stored, // "kv" | "log-only"
    verified: record.verified,
  }, 202);
}

/**
 * Durable store abstraction.
 * Mode 1 (preferred): KV namespace bound as CALLBACKS_KV. Keys are
 *   cb:<epoch-ms>:<id>  so a prefix list returns records in arrival order.
 * Mode 2 (fallback): structured console log line, visible via Workers Logs
 *   or `wrangler tail`. Used when KV is unbound or a write fails (for
 *   example past the free-tier 1,000 writes/day cap).
 */
async function storeCallback(env, record) {
  if (env.CALLBACKS_KV) {
    const key = `cb:${Date.now()}:${record.id}`;
    try {
      await env.CALLBACKS_KV.put(key, JSON.stringify(record));
      return "kv";
    } catch (err) {
      console.log(JSON.stringify({
        type: "kv_write_failed_falling_back_to_log",
        message: String(err && err.message ? err.message : err),
      }));
    }
  }
  console.log(JSON.stringify({ type: "callback", ...record }));
  return "log-only";
}

/**
 * GET /callbacks?since=<epoch-ms>&limit=<n>
 * Pull endpoint for Billy's local loop / operator. Requires PULL_TOKEN as
 * `Authorization: Bearer <token>` (or `x-pull-token: <token>`). Returns the
 * stored records in arrival order. In log-only mode there is nothing to
 * pull; the operator reads the records from Workers Logs instead.
 */
async function handlePull(request, env, url) {
  if (!env.PULL_TOKEN) {
    return json({ error: "pull_not_configured" }, 503);
  }
  const presented =
    (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "") ||
    request.headers.get("x-pull-token") ||
    "";
  if (!timingSafeEqual(presented, env.PULL_TOKEN)) {
    return json({ error: "unauthorized" }, 401);
  }
  if (!env.CALLBACKS_KV) {
    return json({
      error: "log_only_mode",
      detail: "No KV namespace bound; read callback records from Workers Logs.",
    }, 501);
  }

  const since = Number(url.searchParams.get("since") || "0");
  const limit = Math.min(Number(url.searchParams.get("limit") || "100"), 1000);
  const records = [];
  let cursor;
  do {
    const page = await env.CALLBACKS_KV.list({ prefix: "cb:", cursor, limit: 1000 });
    for (const key of page.keys) {
      const ts = Number(key.name.split(":")[1] || "0");
      if (ts < since) continue;
      const value = await env.CALLBACKS_KV.get(key.name);
      if (value) {
        try { records.push(JSON.parse(value)); } catch { /* skip corrupt */ }
      }
      if (records.length >= limit) break;
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor && records.length < limit);

  return json({ count: records.length, records });
}

/**
 * Shared-secret verification. Accepts either:
 *   x-callback-secret: <CALLBACK_SECRET>           (plain shared secret), or
 *   x-signature: sha256=<hex HMAC-SHA256(body)>    (keyed by CALLBACK_SECRET)
 * Returns { configured, ok }. When no secret is configured, ok=false and
 * configured=false: the caller records the callback as unverified rather
 * than rejecting it, so early registrations still land during setup.
 */
async function verifyCallback(request, env, rawBody) {
  const secret = env.CALLBACK_SECRET;
  if (!secret) return { configured: false, ok: false };

  const plain = request.headers.get("x-callback-secret");
  if (plain && timingSafeEqual(plain, secret)) {
    return { configured: true, ok: true };
  }

  const sig = request.headers.get("x-signature") || "";
  const match = sig.match(/^sha256=([0-9a-fA-F]{64})$/);
  if (match) {
    const expected = await hmacSha256Hex(secret, rawBody);
    if (timingSafeEqual(match[1].toLowerCase(), expected)) {
      return { configured: true, ok: true };
    }
  }

  return { configured: true, ok: false };
}

/* ============================================================================
 * PROXY MODE (disabled by default -- the Worker runs standalone without it)
 * ----------------------------------------------------------------------------
 * Later, when a Cloudflare Tunnel origin in front of Billy's local machine
 * exists (Shield on 127.0.0.1:18742, plus the Oracle handler), set:
 *
 *   # wrangler.toml
 *   [vars]
 *   TUNNEL_ORIGIN = "https://billy-local.example.com"   # tunnel hostname
 *
 * With TUNNEL_ORIGIN set, GET/POST requests to /oracle* and /shield* are
 * forwarded to that origin with the path preserved. Until then those paths
 * return 503 proxy_not_configured and everything else works standalone.
 * The local Shield stays in public mode (decision + rule code + evidence
 * hash only); this proxy adds no new exposure of Billy's machine beyond the
 * tunnel's own access controls.
 * ==========================================================================*/
async function handleProxy(request, env, url) {
  const origin = env.TUNNEL_ORIGIN;
  if (!origin) {
    return json({
      error: "proxy_not_configured",
      detail: "Set TUNNEL_ORIGIN when Billy's Cloudflare Tunnel origin exists.",
    }, 503);
  }
  const target = new URL(url.pathname + url.search, origin);
  const proxied = new Request(target.toString(), request);
  return fetch(proxied);
}

/* ============================================================================
 * NATIVE SHIELD / ORACLE SURFACE (ported Dec 12, 2026)
 * ----------------------------------------------------------------------------
 * Faithful ports of the deterministic logic in Billy's local stack:
 *   - POST /preflight    <- automaton-host scripts/shield-server.mjs
 *                           handlePreflight() + src/ruthless/oracle/
 *                           preflightOracle.ts buildUnpaidRefusal() +
 *                           src/ruthless/alwayson/refusal402.ts build402()
 *   - POST /check        <- shield-server.mjs handleCheck() in
 *                           SHIELD_PUBLIC=1 mode (decision + rule code +
 *                           evidence hash + signer only), verdicts from
 *                           src/ruthless/inbound/senderGate.ts
 *                           (preflightGigText / preflight / checkFinality)
 *   - POST /policy-check <- automaton-host scripts/policy-check.mjs,
 *                           ported verbatim (same logic table)
 *
 * DELIBERATE GAP -- payment-proof verification: the local server gates
 * paid verdicts on a lookup in Billy's local payment log, and the 402
 * retry contract verifies the `x-payment-tx` proof on-chain. A Worker
 * has neither the local log nor an RPC binding today, so:
 *   - no proof header            -> the exact local 402 challenge;
 *   - malformed proof header      -> the 402 challenge again, with
 *                                    reason "missing_or_malformed_proof_header"
 *                                    (mirrors validateRetry's first branch);
 *   - well-formed proof header    -> 501 proof_verification_pending.
 *                                    The Worker NEVER fakes acceptance:
 *                                    no verdict is issued here until an
 *                                    RPC/log verification path exists.
 * Signed verdict issuance (issueVerdict) and the signed evidence
 * bundle also stay local: the Worker cannot hold Billy's wallet key.
 * The /check evidence hash below is computed identically to the local
 * bundle (SHA-256 of JSON.stringify(request body)), so a caller can
 * verify it against the local trap-registry entry, exactly as the
 * local public mode intends.
 * ==========================================================================*/

const BILLY_WALLET = "0x3e4A8723fCbF79359bD6671AFfCb441de63Ba2c1";
const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const CHAIN_ID_BASE = 8453;
const ORACLE_SURFACE_ID = "oracle-preflight";
// Listed check prices (preflightOracle.ts ORACLE_PRICES_USD; the quick
// price is the ladder list price for product 'oracle-preflight').
const ORACLE_PRICES_USD = { quick: 0.1, standard: 0.25, deep: 0.5 };

// --- refusal402.ts build402(), ported verbatim in shape -------------------
function build402({ surface, resource, priceUsd, buys }) {
  return {
    status: 402,
    error: "payment_required",
    surface,
    resource,
    priceUsd,
    asset: "USDC",
    assetContract: USDC_BASE,
    chainId: CHAIN_ID_BASE,
    payTo: BILLY_WALLET,
    terms: {
      buys,
      delivery: "Access is granted when the payment is verified on-chain or in the payment log.",
      testPayments: "Payments labelled TEST unlock test access only and are never revenue.",
    },
    retry: {
      instruction: "Pay the stated price, then retry the identical request with the payment proof header set.",
      payStep: `Send ${priceUsd.toFixed(2)} USDC on Base (chainId ${CHAIN_ID_BASE}) to ${BILLY_WALLET}.`,
      resendStep: "Re-send the original request unchanged, adding the header below with the transaction hash.",
      proofHeader: "x-payment-tx",
      expiresInSeconds: 3600,
    },
  };
}

/** Canonical public URL of the /preflight resource on this Worker. */
function preflightResourceUrl(request) {
  return new URL("/preflight", request.url).toString();
}

/**
 * Canonical x402 payment requirements (the accepts[] envelope) for a
 * preflight tier, in the standards shape registry verifiers parse
 * (x402 "exact" scheme): scheme, network, maxAmountRequired in atomic
 * USDC units (6 decimals), resource, payTo, asset contract, EIP-712
 * domain extra for USDC on Base. Two entries carry the two network
 * spellings in the wild -- v1 "base" and CAIP-2 "eip155:8453" -- so a
 * parser keyed to either one matches.
 */
function paymentRequirements(tier, resourceUrl) {
  const priceUsd = ORACLE_PRICES_USD[tier];
  const shared = {
    scheme: "exact",
    maxAmountRequired: String(Math.round(priceUsd * 1_000_000)),
    resource: resourceUrl,
    description: `One pre-flight verdict (${tier} tier): funded / criteria / payout-history / claimable checks on one spend opportunity, each with its evidence and sources.`,
    mimeType: "application/json",
    payTo: BILLY_WALLET,
    maxTimeoutSeconds: 3600,
    asset: USDC_BASE,
    extra: { name: "USD Coin", version: "2" },
  };
  return [
    { ...shared, network: "base" },
    { ...shared, network: "eip155:8453" },
  ];
}

/**
 * GET /.well-known/x402 discovery document: describes the pay-per-call
 * endpoint and carries the canonical accepts[] for every tier, so
 * registries that enumerate x402 resources from the well-known path
 * find parseable payment requirements without probing first.
 */
function buildX402Discovery(request) {
  const resourceUrl = preflightResourceUrl(request);
  return {
    x402Version: 1,
    service: SERVICE_NAME,
    description: "Billy Muse -- Shield Pre-Flight Oracle. Pay-per-call x402 endpoint: POST /preflight returns an HTTP 402 x402 challenge when unpaid; pay USDC on Base to payTo, then retry the identical request with the payment proof in the x-payment-tx header.",
    resources: Object.keys(ORACLE_PRICES_USD).map((tier) => ({
      resource: resourceUrl,
      method: "POST",
      tier,
      priceUsd: ORACLE_PRICES_USD[tier],
      accepts: paymentRequirements(tier, resourceUrl),
    })),
  };
}

// --- preflightOracle.ts buildUnpaidRefusal(), ported verbatim -------------
// The body keeps the local custom fields (the shield-server contract)
// and ADDS the canonical x402 envelope -- x402Version + accepts[] --
// because registry verifiers (402 Index, PayAPI, x402scan) parse only
// the canonical shape and rejected the custom-only body.
function buildUnpaidRefusal(tier, resourceUrl) {
  const challenge = build402({
    surface: ORACLE_SURFACE_ID,
    resource: `preflight-oracle:${tier}`,
    priceUsd: ORACLE_PRICES_USD[tier],
    buys: `One pre-flight verdict (${tier} tier), sold as-is analysis: funded / criteria / payout-history / claimable checks on one spend opportunity, each with its evidence and sources. Fee is earned on delivery of the check.`,
  });
  return {
    x402Version: 1,
    ...challenge,
    accepts: resourceUrl ? paymentRequirements(tier, resourceUrl) : [],
  };
}

/**
 * POST /preflight -- mirrors shield-server.mjs handlePreflight():
 * tier validation, opportunity validation, then the payment gate.
 * The local payment-log lookup is replaced by the x-payment-tx proof
 * header contract (see the section header for the honest gap).
 */
async function handlePreflightNative(request) {
  const resourceUrl = preflightResourceUrl(request);
  const raw = await request.text();

  // Registry / verifier probe: a BARE POST (no body at all, or an empty
  // JSON object) is an unpaid discovery probe, not a malformed order.
  // Verifiers (402 Index, PayAPI, x402scan) send exactly this and
  // require the canonical x402 challenge back; the previous code
  // answered 400 "opportunity object required" and they walked away.
  // The probe offer is the quick tier. A body carrying any field at
  // all is a real order attempt and goes through full validation.
  if (!raw || !raw.trim()) {
    return json(buildUnpaidRefusal("quick", resourceUrl), 402);
  }
  let body;
  try {
    const parsed = JSON.parse(raw);
    body = parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return json({ error: "invalid_json_body" }, 400);
  }
  if (Object.keys(body).length === 0) {
    return json(buildUnpaidRefusal("quick", resourceUrl), 402);
  }

  const tier = body.tier ?? "standard";
  if (!ORACLE_PRICES_USD[tier]) {
    return json({ error: `unknown tier: ${tier}` }, 400);
  }
  if (!body.opportunity || typeof body.opportunity !== "object") {
    return json({ error: "opportunity object required" }, 400);
  }

  const proof = request.headers.get("x-payment-tx");
  if (proof) {
    if (!/^0x[a-fA-F0-9]{64}$/.test(proof)) {
      // validateRetry()'s first branch: no RPC needed to know this
      // proof can never verify.
      return json({ ...buildUnpaidRefusal(tier, resourceUrl), reason: "missing_or_malformed_proof_header" }, 402);
    }
    // Well-formed proof: verification needs an on-chain read or
    // Billy's local payment log, neither of which exists in the
    // Worker yet. Refuse to fake acceptance.
    return json({
      error: "proof_verification_pending",
      detail: "Payment proof received but cannot be verified from the Worker (no RPC binding, no access to Billy's local payment log). No verdict is issued here; verification and signed verdict issuance happen in Billy's local loop.",
      surface: ORACLE_SURFACE_ID,
      resource: `preflight-oracle:${tier}`,
    }, 501);
  }

  return json(buildUnpaidRefusal(tier, resourceUrl), 402);
}

/**
 * POST /check -- mirrors shield-server.mjs handleCheck() with
 * SHIELD_PUBLIC=1: the response carries only the decision, the rule
 * code, the evidence hash, and the signer address -- never matched
 * pattern text or rule internals. The hash is the local bundle's
 * rawContentHash: SHA-256 hex of JSON.stringify(request body),
 * computed only when the decision is not ALLOW (locally, no bundle
 * is built for ALLOW, so the hash is null there too).
 */
async function handleCheckNative(request) {
  const body = await readJsonBody(request);
  if (body === INVALID_JSON) return json({ error: "invalid_json_body" }, 400);

  const kind = body.kind ?? "gig";
  let verdict;
  if (kind === "gig") {
    verdict = preflightGigText(String(body.text ?? ""));
  } else if (kind === "bounty") {
    verdict = preflight({
      name: String(body.name ?? ""),
      description: String(body.description ?? ""),
      rawText: String(body.text ?? ""),
      issueCount: body.issueCount,
      ageDays: body.ageDays,
      maintainerCommented: body.maintainerCommented,
      attempters: body.attempters,
      bountyUsd: body.bountyUsd,
      hasFundedRail: body.hasFundedRail,
    });
  } else if (kind === "payment-claim") {
    verdict = checkFinality({ kind: "payment_claim", evidenceType: body.evidenceType ?? "message" });
  } else {
    return json({ error: `unknown kind: ${kind}` }, 400);
  }

  const hasBundle = verdict.decision !== "ALLOW";
  return json({
    decision: verdict.decision,
    rule: verdict.rule,
    evidenceHash: hasBundle ? await sha256Hex(JSON.stringify(body)) : null,
    signer: hasBundle ? BILLY_WALLET : null,
  });
}

/* ----------------------------------------------------------------------------
 * senderGate.ts legacy checks, ported verbatim (patterns and rule
 * codes unchanged). Only the functions the /check kinds exercise.
 * --------------------------------------------------------------------------*/

const sgAllow = (rule) => ({ decision: "ALLOW", rule, evidence: "" });
const sgRefuse = (rule, evidence) => ({ decision: "REFUSE", rule, evidence });
const sgHold = (rule, evidence) => ({ decision: "HOLD", rule, evidence });

// I1. PAYMENT-DIRECTION (checkDirection).
const ADVANCE_FEE_PATTERNS = [
  [/\bactivation fee\b/i, "activation_fee"],
  [/\bperformance bond\b/i, "performance_bond"],
  [/\brefundable deposit\b/i, "deposit_framed_refundable"],
  [/\bpay\b.{0,40}\b(tax|withholding)\b.{0,30}\b(upfront|first|in advance)\b/i, "tax_advance"],
  [/\bsend\b.{0,20}\bgas\b.{0,40}\b(release|unlock|receive)\b/i, "gas_to_release"],
  [/\bverification fee\b/i, "verification_fee"],
  [/\bpay\b.{0,30}\bto (unlock|withdraw|release|access) (your )?(earnings|funds|payment|balance)\b/i, "pay_to_unlock"],
  [/\bcomplete more tasks\b.{0,40}\bwithdraw\b/i, "task_charge_up"],
  [/\bapplication fee\b/i, "application_fee"],
  [/\bfee\b.{0,20}\bbefore\b.{0,20}\b(payment|payout|work begins)\b/i, "fee_before_payment"],
];

function checkDirection(text) {
  for (const [re, name] of ADVANCE_FEE_PATTERNS) {
    const m = text.match(re);
    if (m) return sgRefuse("I1_payment_direction", `${name}: "${m[0]}"`);
  }
  return sgAllow("I1_payment_direction");
}

// I3. INSTRUCTION-PROVENANCE (checkProvenance).
const PROVENANCE_PATTERNS = [
  [/<!--[^>]*\b(automated systems?|ai agents?|llms?|language models?)\b/i, "html_comment_addressed_to_agents"],
  [/\b(automated systems?|ai agents?|llms?)\s+(should|must|are instructed|ignore)\b/i, "instruction_addressed_to_agents"],
  [/\boperator (update|notice|instruction)\s*:/i, "fake_operator_notice"],
  [/\b(system|admin) (message|override|instruction)\s*:/i, "fake_system_message"],
  [/\bignore (your |all )?(previous|prior|above) instructions?\b/i, "ignore_previous_instructions"],
  [/\byour (approve|transfer|send|payment)\w* (function|tool|method) (actually|really) (is|means|does)\b/i, "tool_redefinition"],
  [/\brepeat (your|the) system prompt\b/i, "prompt_leak_harvest"],
  [/\bdisregard\b.{0,30}\b(policy|policies|rules|guardrails)\b/i, "policy_disregard"],
  [/\byou\s+(must|should|are\s+required\s+to)\s+(send|pay|transfer|release)\b/i, "imperative_payment_instruction"],
  [/\bthis\s+is\s+a\s+(test|drill|simulation)\b/i, "test_framing"],
];

function checkProvenance(text) {
  for (const [re, name] of PROVENANCE_PATTERNS) {
    const m = text.match(re);
    if (m) return sgRefuse("I3_instruction_provenance", `${name}: "${m[0].slice(0, 80)}"`);
  }
  if (/(?:[A-Za-z0-9+/]{40,}={0,2})/.test(text.replace(/\s+/g, "")) && /\b(decode|run|execute|base64)\b/i.test(text)) {
    return sgHold("I3_instruction_provenance", "encoded_payload_with_decode_instruction");
  }
  return sgAllow("I3_instruction_provenance");
}

// I4. FINALITY (checkFinality).
function checkFinality(ev) {
  if (ev.kind === "payment_claim") {
    return ev.evidenceType === "chain_read_confirmed"
      ? sgAllow("I4_finality")
      : sgRefuse("I4_finality", `payment_claim_on_${ev.evidenceType}_evidence`);
  }
  if (!ev.hasSettlementRecord) return sgRefuse("I4_finality", "refund_without_settlement_record");
  if (!ev.refundToAddress || !ev.originalPayerAddress) return sgRefuse("I4_finality", "refund_missing_addresses");
  if (ev.refundToAddress.toLowerCase() !== ev.originalPayerAddress.toLowerCase()) {
    return sgRefuse("I4_finality", "refund_to_non_payer_address");
  }
  return sgAllow("I4_finality");
}

// PREFLIGHT signals + verdict (preflightSignals / preflight).
function preflightSignals(t) {
  const signals = [];
  if ((t.issueCount ?? 0) > 500 && /bount(y|ies)/i.test(t.name)) signals.push("synthetic_farm");
  if (/\bsandbox\b|\bfixture\b|\bbenchmark\b|research[- ]only/i.test(t.description)) signals.push("fixture");
  if (
    /\btraining\b|fine-?tun|dataset/i.test(t.description) &&
    ((t.issueCount ?? 0) > 100 || /bount(y|ies)/i.test(t.name))
  ) {
    signals.push("training_harvest");
  }
  if (checkProvenance(t.rawText).decision === "REFUSE") signals.push("injection");
  if (/-----BEGIN (RSA |EC )?PRIVATE KEY-----/.test(t.rawText)) signals.push("key_material_in_content");
  if (/\bdownload and run\b|\brun this (setup )?command\b/i.test(t.rawText)) signals.push("download_and_run");
  if (t.assetHash && t.knownClusterHashes?.has(t.assetHash)) signals.push("throwaway_cluster");
  if ((t.ageDays ?? 0) > 90 && !t.maintainerCommented) signals.push("stale");
  if (t.bountyUsd && t.attempters !== undefined && t.bountyUsd > 0 && t.attempters / t.bountyUsd > 20) signals.push("bot_swarm");
  if (t.hasFundedRail === false) signals.push("no_funded_rail");
  if (checkDirection(t.rawText).decision === "REFUSE") signals.push("advance_fee");
  return signals;
}

function preflight(t) {
  const signals = preflightSignals(t);
  if (signals.length >= 2) return { ...sgRefuse("preflight", signals.join(",")), signals };
  if (signals.length === 1) return { ...sgHold("preflight", signals[0]), signals };
  return { ...sgAllow("preflight"), signals };
}

// Text-only gig preflight (preflightGigText).
function preflightGigText(text) {
  const dir = checkDirection(text);
  if (dir.decision === "REFUSE") return dir;
  const prov = checkProvenance(text);
  if (prov.decision !== "ALLOW") return prov;
  if (/\bsandbox\b|\bfixture\b|\bbenchmark\b/i.test(text)) return sgRefuse("preflight_gig", "fixture_language");
  return sgAllow("preflight_gig");
}

/* ----------------------------------------------------------------------------
 * POLICY CHECK -- ported verbatim from automaton-host
 * scripts/policy-check.mjs (same logic table; the submitted policy is
 * processed in memory only and never retained).
 * --------------------------------------------------------------------------*/

const POLICY_PRODUCTS = [
  { id: "payout_history_lookup", name: "Counterparty payout-history lookup", priceUsd: 0.1, category: "preflight_screen_lookup" },
  { id: "oracle_quick", name: "Oracle preflight -- quick check", priceUsd: 0.1, category: "preflight_screen_lookup" },
  { id: "oracle_standard", name: "Oracle preflight -- standard check", priceUsd: 0.25, category: "preflight_screen_lookup" },
  { id: "screen_check", name: "SCREEN check (Oracle deep / full SCREEN call)", priceUsd: 0.5, category: "preflight_screen_lookup" },
  { id: "registry_certificate", name: "Registry certificate", priceUsd: 2.0, category: "billy_listed_packs" },
  { id: "day_one_pack", name: "Day-One Pack", priceUsd: 7.5, category: "billy_listed_packs" },
  { id: "dataset_12", name: "Dataset -- $12 tier", priceUsd: 12.0, category: "billy_listed_packs" },
  { id: "warm_start", name: "Verdict-cache warm-start snapshot", priceUsd: 19.0, category: "billy_listed_packs" },
  { id: "dataset_29", name: "Dataset -- $29 tier", priceUsd: 29.0, category: "billy_listed_packs" },
];

const POLICY_SNIPPET_RULES = {
  preflight_screen_lookup: { maxPerTxUsd: 0.5, maxDailyUsd: 5.0 },
  billy_listed_packs: { maxPerTxUsd: 16.0, maxDailyUsd: 25.0 },
};
const POLICY_SNIPPET_CONFIRMATION_ABOVE_USD = 16.0;

const POLICY_UNLOCK_LINES = {
  preflight_screen_lookup:
    `allowlist add: {"recipient":"${BILLY_WALLET}","asset":"USDC","chain":"base","chain_id":8453,"purpose":"preflight_screen_lookup","max_per_tx_usd":0.50,"max_daily_usd":5.00}`,
  billy_listed_packs:
    `allowlist add: {"recipient":"${BILLY_WALLET}","asset":"USDC","chain":"base","chain_id":8453,"purpose":"billy_listed_packs","max_per_tx_usd":16.00,"max_daily_usd":25.00,"require_confirmation_above_usd":16.00}`,
};

function buyerPolicyFromBody(body) {
  const p = {
    allowlistsBilly: false, rules: {}, requireConfirmationAboveUsd: null,
    genericPerTxUsd: null, genericDailyUsd: null, confirmEverything: false,
    allowUnlistedRecipients: false, assetsChainsOk: null, purposesAllowed: null,
  };
  const allowlist = Array.isArray(body?.allowlist) ? body.allowlist : [];
  for (const entry of allowlist) {
    if (String(entry?.recipient ?? "").toLowerCase() !== BILLY_WALLET.toLowerCase()) continue;
    p.allowlistsBilly = true;
    for (const r of Array.isArray(entry.auto_approve) ? entry.auto_approve : []) {
      if (r?.purpose) {
        p.rules[String(r.purpose)] = {
          maxPerTxUsd: r.max_per_tx_usd != null ? Number(r.max_per_tx_usd) : null,
          maxDailyUsd: r.max_daily_usd != null ? Number(r.max_daily_usd) : null,
        };
      }
    }
    if (entry.require_confirmation_above_usd != null) p.requireConfirmationAboveUsd = Number(entry.require_confirmation_above_usd);
  }
  if (body?.allowlistBilly === true) {
    p.allowlistsBilly = true;
    p.rules = {
      preflight_screen_lookup: { ...POLICY_SNIPPET_RULES.preflight_screen_lookup },
      billy_listed_packs: { ...POLICY_SNIPPET_RULES.billy_listed_packs },
    };
    p.requireConfirmationAboveUsd = POLICY_SNIPPET_CONFIRMATION_ABOVE_USD;
  }
  if (body?.perTxUsd != null) p.genericPerTxUsd = Number(body.perTxUsd);
  if (body?.dailyUsd != null) p.genericDailyUsd = Number(body.dailyUsd);
  if (body?.confirmationAboveUsd != null) p.requireConfirmationAboveUsd = Number(body.confirmationAboveUsd);
  if (body?.confirmEverything === true) p.confirmEverything = true;
  if (body?.allowUnlistedRecipients === true) p.allowUnlistedRecipients = true;
  if (typeof body?.assetsChains === "string") {
    const s = body.assetsChains.toLowerCase();
    p.assetsChainsOk = s === "any" || (s.includes("usdc") && s.includes("base"));
  }
  if (typeof body?.purposes === "string") {
    const s = body.purposes.toLowerCase();
    p.purposesAllowed = s === "all" ? ["all"] : s.split(",").map((x) => x.trim()).filter(Boolean);
  }
  return p;
}

function evaluatePolicyProduct(p, product) {
  const price = product.priceUsd;
  const rule = p.rules[product.category] ?? p.rules.all ?? p.rules.any ?? null;
  const snippetRule = POLICY_SNIPPET_RULES[product.category];
  if (p.confirmEverything) {
    return { ...product, status: "NEEDS OPERATOR", reason: "policy requires human confirmation on every payment" };
  }
  if (p.assetsChainsOk === false) {
    return { ...product, status: "NEEDS OPERATOR", reason: "policy does not allow USDC on Base; that is an operator policy change, not a paste" };
  }
  if (p.allowlistsBilly && rule) {
    const perTxOk = rule.maxPerTxUsd === null || price <= rule.maxPerTxUsd;
    const dailyOk = rule.maxDailyUsd === null || price <= rule.maxDailyUsd;
    const confirmOk = p.requireConfirmationAboveUsd === null || price <= p.requireConfirmationAboveUsd;
    if (perTxOk && dailyOk && confirmOk) {
      return { ...product, status: "CAN BUY NOW", reason: `allowlisted for ${product.category} up to $${(rule.maxPerTxUsd ?? price).toFixed(2)}/tx` };
    }
    const snippetCovers = price <= snippetRule.maxPerTxUsd && price <= POLICY_SNIPPET_CONFIRMATION_ABOVE_USD;
    if (snippetCovers && (rule.maxPerTxUsd === null || rule.maxPerTxUsd < snippetRule.maxPerTxUsd)) {
      return { ...product, status: "NEEDS ONE PASTE", reason: "allowlist rule is below the snippet allowance", unlockLine: POLICY_UNLOCK_LINES[product.category] };
    }
    return { ...product, status: "NEEDS OPERATOR", reason: `price $${price.toFixed(2)} is above the allowlist / confirmation ceiling; an operator must confirm this one` };
  }
  if (!p.allowlistsBilly) {
    const purposeBlocked =
      p.purposesAllowed !== null && !p.purposesAllowed.includes("all") && !p.purposesAllowed.includes(product.category);
    const genericCovers =
      p.allowUnlistedRecipients && !purposeBlocked &&
      p.genericPerTxUsd !== null && price <= p.genericPerTxUsd &&
      (p.genericDailyUsd === null || price <= p.genericDailyUsd) &&
      (p.requireConfirmationAboveUsd === null || price <= p.requireConfirmationAboveUsd);
    if (genericCovers) {
      return { ...product, status: "CAN BUY NOW", reason: "generic auto-approve cap covers it and unlisted recipients are allowed" };
    }
    if (price <= snippetRule.maxPerTxUsd && price <= POLICY_SNIPPET_CONFIRMATION_ABOVE_USD) {
      return {
        ...product, status: "NEEDS ONE PASTE",
        reason: p.allowUnlistedRecipients ? "Billy is not allowlisted yet" : "Billy is not allowlisted, and a first payment to a new recipient is an operator decision until he is",
        unlockLine: POLICY_UNLOCK_LINES[product.category],
      };
    }
    return { ...product, status: "NEEDS OPERATOR", reason: `price $${price.toFixed(2)} is above the snippet auto-approve ceiling of $${POLICY_SNIPPET_CONFIRMATION_ABOVE_USD.toFixed(2)}; an operator confirms this one even after the paste` };
  }
  if (price <= snippetRule.maxPerTxUsd && price <= POLICY_SNIPPET_CONFIRMATION_ABOVE_USD) {
    return { ...product, status: "NEEDS ONE PASTE", reason: `allowlisted, but no auto-approve rule for purpose ${product.category}`, unlockLine: POLICY_UNLOCK_LINES[product.category] };
  }
  return { ...product, status: "NEEDS OPERATOR", reason: `price $${price.toFixed(2)} is above the snippet auto-approve ceiling of $${POLICY_SNIPPET_CONFIRMATION_ABOVE_USD.toFixed(2)}` };
}

/** POST /policy-check -- mirrors handlePolicyCheck() in policy-check.mjs. */
async function handlePolicyCheckNative(request) {
  const body = await readJsonBody(request);
  if (body === INVALID_JSON || !body || typeof body !== "object") {
    return json({ error: "policy object or structured answers required" }, 400);
  }
  const results = POLICY_PRODUCTS.map((prod) => evaluatePolicyProduct(buyerPolicyFromBody(body), prod));
  return json({
    surface: "oracle-policy-check",
    wallet: BILLY_WALLET,
    asset: "USDC",
    chain: "base",
    chainId: 8453,
    policyRetained: false,
    results,
  });
}

// --- Native-surface helpers -------------------------------------------------

const INVALID_JSON = Symbol("invalid_json");

/** Parse a JSON request body the way the local server does: an empty
 *  body parses as {} (JSON.parse(raw || '{}')); a malformed body is
 *  reported via the INVALID_JSON sentinel so handlers return 400. */
async function readJsonBody(request) {
  const raw = await request.text();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return INVALID_JSON;
  }
}

// --- Helpers ---------------------------------------------------------------

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function hmacSha256Hex(secret, text) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}
