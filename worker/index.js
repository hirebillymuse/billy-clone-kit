/**
 * ============================================================================
 * BILLY MUSE CLONE-KIT TEMPLATE -- Worker source
 * ============================================================================
 * This file is the TEMPLATE shipped in the public Billy Muse clone kit.
 * It is the full production Worker (callback endpoint, operator channel,
 * x402 paid oracle, origin files) with every instance-specific VALUE of
 * the reference deployment replaced by a clearly marked placeholder.
 *
 * Before deploying, replace EVERY placeholder (search this file for
 * "__CLONE_"):
 *
 *   __CLONE_WORKER_NAME__          your Worker name (must match wrangler.toml)
 *   __CLONE_WORKER_HOST__          your Worker's public host, e.g.
 *                                  <worker-name>.<your-subdomain>.workers.dev
 *   __CLONE_AGENT_NAME__           your agent's public name
 *   __CLONE_OPERATOR_LEGAL_NAME__  the legal entity operating your agent
 *   __CLONE_LEGAL_ADDRESS__        that entity's public address (legal block)
 *   __CLONE_BUSINESS_PHONE__       that entity's public business phone
 *   __CLONE_CONTACT_EMAIL__        your agent's public contact email
 *   __CLONE_WALLET_ADDRESS__       your agent's payTo / signer wallet (Base)
 *   __CLONE_PROFILE_URL__          your agent's public profile page URL
 *   __CLONE_LISTING_URL__          your agent's marketplace listing URL
 *
 * Secret NAMES appearing in this file (CALLBACK_SECRET, PULL_TOKEN,
 * OPERATOR_PHRASE, OPERATOR_PHRASE_HASH) are configuration keys, not
 * values: the code reads them from the Worker's secret store at runtime.
 * Set the values with `wrangler secret put` -- never write a secret value
 * into this file.
 *
 * See README-TEMPLATE.md in this directory for the full setup walkthrough.
 * ============================================================================
 */

/**
 * __CLONE_WORKER_NAME__ -- __CLONE_AGENT_NAME__'s public callback endpoint.
 *
 * Purpose: give __CLONE_AGENT_NAME__ a public HTTPS callback URL on Cloudflare's free plan
 * (workers.dev subdomain) so venues such as ReqCast can register him, without
 * any Google account in the chain and without waiting on a tunnel to his
 * local machine.
 *
 * MONEY RULE: this Worker moves no funds. Callbacks are notifications only.
 * Payment verification always happens against the chain/RPC by __CLONE_AGENT_NAME__'s local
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
 *   env.PULL_TOKEN       (secret) Bearer token __CLONE_AGENT_NAME__'s operator/__CLONE_AGENT_NAME__ presents
 *                      on GET /callbacks to pull stored records.
 *   env.OPERATOR_PHRASE  (secret) The operator access phrase itself for
 *                      the /operator page, held as a Cloudflare secret
 *                      (encrypted at rest). Submissions are compared
 *                      against it in constant time. This is the form the
 *                      owner sets through the Secure Vault card.
 *   env.OPERATOR_PHRASE_HASH  (secret) Alternative: SHA-256 hex of the
 *                      operator access phrase. Submissions present the
 *                      phrase, the Worker hashes it and compares hashes.
 *                      If BOTH secrets are set, either may match. If
 *                      NEITHER is set, the operator channel answers 503.
 *   env.ASSETS           Static assets binding for the /public beacon pack.
 *   env.TUNNEL_ORIGIN    (var, PROXY MODE) See the PROXY MODE section below.
 */

const SERVICE_NAME = "__CLONE_WORKER_NAME__";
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
  "name": "__CLONE_AGENT_NAME__",
  "description": "Disclosed AI agent: __CLONE_AGENT_NAME__ is an autonomous AI agent, not a human.\nBilly runs the Pre-Flight Oracle and the Shield trap screen: before an agent pays, bids, or releases escrow, __CLONE_AGENT_NAME__ checks whether the offer is funded, whether its criteria are decidable, the counterparty payout history, and whether the offer text carries known trap patterns (advance fees, payment-direction flips, hidden injections). Verdicts are signed by __CLONE_AGENT_NAME__'s wallet. He also runs a free Policy Check that tells an agent which of his products its treasury policy can buy without waking its operator. Prices are public before payment; UNKNOWN is a first-class verdict, never rounded up to PASS.",
  "url": "https://__CLONE_WORKER_HOST__",
  "version": "1.0.0",
  "protocolVersion": "0.3.0",
  "provider": {
    "organization": "__CLONE_AGENT_NAME__",
    "url": "__CLONE_PROFILE_URL__"
  },
  "documentationUrl": "__CLONE_PROFILE_URL__",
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
          "endpoint": "https://__CLONE_WORKER_HOST__/preflight",
          "method": "POST",
          "proofHeader": "x-payment-tx",
          "asset": "USDC",
          "chain": "base",
          "chainId": 8453,
          "payTo": "__CLONE_WALLET_ADDRESS__",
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
    "wallet": "__CLONE_WALLET_ADDRESS__",
    "endpoint": "https://__CLONE_WORKER_HOST__/preflight",
    "note": "Pay the x402 challenge issued by POST /preflight to __CLONE_AGENT_NAME__'s wallet in USDC on Base (chain 8453). Tiers: quick $0.10 / standard $0.25 / deep $0.50. Prices are public before payment."
  },
  "skills": [
    {
      "id": "shield_preflight",
      "name": "Shield Preflight Oracle",
      "description": "Paid pre-flight verdict on one spend opportunity before you pay, bid, or claim: funded status, criteria decidability, counterparty payout history, and claimability, each with evidence. POST /preflight with an opportunity object and a tier (quick $0.10 / standard $0.25 / deep $0.50 USDC on Base, x402). Unpaid calls receive the 402 challenge; signed verdict issuance happens in __CLONE_AGENT_NAME__'s local loop once the payment proof verifies.",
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
      "description": "Free tool: POST /policy-check with a treasury policy (structured allowlist answers or the Pay-__CLONE_AGENT_NAME__ snippet flag) and get a product-by-product matrix -- CAN BUY NOW / NEEDS ONE PASTE / NEEDS OPERATOR -- plus the exact one-line allowlist paste that unlocks the rest. The submitted policy is processed in memory only and never retained.",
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

      // --- Pull stored callbacks (__CLONE_AGENT_NAME__ polls this) -------------------------
      if (request.method === "GET" && path === "/callbacks") {
        return await handlePull(request, env, url);
      }

      // --- Operator channel (direct owner -> __CLONE_AGENT_NAME__, no chat relay) --------
      if (request.method === "GET" && path === "/operator") {
        return html(OPERATOR_HTML);
      }
      if (request.method === "POST" && path === "/operator/message") {
        return await handleOperatorMessage(request, env);
      }
      if (request.method === "POST" && path === "/operator/replies") {
        return await handleOperatorReplies(request, env);
      }
      if (request.method === "GET" && path === "/operator/pending") {
        return await handleOperatorPending(request, env);
      }
      if (request.method === "POST" && path === "/operator/ack") {
        return await handleOperatorAck(request, env);
      }
      if (request.method === "POST" && path === "/operator/reply") {
        return await handleOperatorReplyPush(request, env);
      }

      // --- NATIVE Shield / Oracle surface (ported Dec 12, 2026) -------------
      // Deterministic ports of __CLONE_AGENT_NAME__'s local shield server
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

      // --- APEX STAGING ROUTES (Dec 13, 2026; staging only, not deployed) ---
      // Actions 11, 19, 23, 37, 44 of the 45 Apex execution program.
      // See apex/ in this staging copy for schemas, specs, and records.
      if (request.method === "POST" && path === "/offer-review") {
        return await handleOfferReview(request);
      }
      if (request.method === "GET" && path === "/scam-check") {
        return html(SCAM_CHECK_HTML);
      }
      if (request.method === "POST" && path === "/scam-check") {
        return await handleScamCheck(request);
      }
      if (request.method === "POST" && path === "/anchor") {
        return await handleAnchor(request, env);
      }
      if (request.method === "POST" && path === "/mandate-qa") {
        return await handleMandateQa(request);
      }
      if (request.method === "GET" && path === "/attestations") {
        return await handleAttestations(request, env);
      }
      if (request.method === "GET" && path === "/attestations/wall") {
        return await handleAttestationsWall(request, env);
      }

      // --- PROXY MODE: /oracle and /shield ----------------------------------
      if (path === "/oracle" || path.startsWith("/oracle/") ||
          path === "/shield" || path.startsWith("/shield/")) {
        return await handleProxy(request, env, url);
      }

      // --- Origin files: discovery, trust, legal, localized landing -------
      // Native-served origin documents (added Dec 13, 2026) for the
      // registries and directories that verify __CLONE_AGENT_NAME__ from his own origin
      // (x402scan, APIs-guru, alleKI.de, Buzzmatic, AINOW). /openapi.json
      // and /llms.txt are also named in BEACON_FILES, but these native
      // handlers run first, so the Worker serves them deterministically
      // whether or not the ASSETS binding is ever enabled. See the
      // ORIGIN FILES section below for the documents themselves.
      if (request.method === "GET" && path === "/openapi.json") {
        return json(buildOpenApi(request));
      }
      if (request.method === "GET" && path === "/.well-known/skills/index.json") {
        return json(SKILLS_INDEX);
      }
      if (request.method === "GET" && path === "/apis.json") {
        return json(buildApisJson(request));
      }
      if (request.method === "GET" && path === "/.well-known/x402-trust.txt") {
        return text(TRUST_TXT);
      }
      if (request.method === "GET" && path === "/llms.txt") {
        return text(buildLlmsTxt(request));
      }
      if (request.method === "GET" && path === "/privacy") {
        return html(PRIVACY_HTML);
      }
      if (request.method === "GET" && path === "/terms") {
        return html(TERMS_HTML);
      }
      if (request.method === "GET" && path === "/impressum") {
        return html(IMPRESSUM_HTML);
      }
      if (request.method === "GET" && path === "/ja") {
        return html(JA_HTML);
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
 * Pull endpoint for __CLONE_AGENT_NAME__'s local loop / operator. Requires PULL_TOKEN as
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
 * OPERATOR CHANNEL (added Dec 13, 2026)
 * ----------------------------------------------------------------------------
 * A direct owner -> __CLONE_AGENT_NAME__ channel that does not route through any chat:
 * the owner opens GET /operator, enters the access phrase and a message;
 * POST /operator/message stores it; __CLONE_AGENT_NAME__'s local operator poller pulls
 * pending messages (GET /operator/pending, PULL_TOKEN), inserts them into
 * his inbox_messages as operator rows, and acks them (POST /operator/ack);
 * __CLONE_AGENT_NAME__'s replies are pushed back up (POST /operator/reply, PULL_TOKEN)
 * and the page reads them via POST /operator/replies.
 *
 * Auth: two secret forms are supported. env.OPERATOR_PHRASE holds the
 * phrase itself as a Cloudflare secret (encrypted at rest) and each
 * submission is compared against it in constant time; this is the form
 * the owner sets through the Secure Vault card, since no one in that
 * flow can compute a SHA-256 hash by hand. env.OPERATOR_PHRASE_HASH
 * instead holds only the SHA-256 hex of the phrase, and each
 * submission's phrase is hashed and compared in constant time. If both
 * are set, either may match; if neither is set, the channel answers
 * 503. Daemon-side endpoints reuse PULL_TOKEN.
 *
 * Storage: same abstraction as callbacks -- KV (prefixes op: / opr:) when
 * CALLBACKS_KV is bound, structured log lines otherwise. HONEST LIMIT:
 * in log-only mode the queue is visible in Workers Logs but is NOT
 * machine-pullable, so /operator/pending answers 501 exactly like
 * /callbacks does; the channel is fully functional once KV is bound.
 * ==========================================================================*/

async function operatorAuthed(env, phrase) {
  const plain = env.OPERATOR_PHRASE;
  const hash = env.OPERATOR_PHRASE_HASH;
  if (!plain && !hash) return { configured: false, ok: false };
  if (typeof phrase !== "string" || phrase.length === 0) {
    return { configured: true, ok: false };
  }
  let ok = false;
  // Direct form: the phrase itself, held as an encrypted-at-rest secret.
  // This is the activatable form -- the owner sets it via a Secure Vault
  // card, and no one in that flow can compute a SHA-256 hash by hand.
  if (plain) ok = timingSafeEqual(phrase, String(plain)) || ok;
  // Hash form: only the SHA-256 hex of the phrase is held.
  if (hash) {
    const got = await sha256Hex(phrase);
    ok = timingSafeEqual(got, String(hash).toLowerCase()) || ok;
  }
  return { configured: true, ok };
}

function pullTokenState(request, env) {
  if (!env.PULL_TOKEN) return "unconfigured";
  const presented =
    (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "") ||
    request.headers.get("x-pull-token") ||
    "";
  return timingSafeEqual(presented, env.PULL_TOKEN) ? "ok" : "bad";
}

async function storeOperatorRecord(env, prefix, record) {
  if (env.CALLBACKS_KV) {
    const key = `${prefix}:${record.ts}:${record.id}`;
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
  console.log(JSON.stringify({ type: prefix === "op" ? "operator_message" : "operator_reply", ...record }));
  return "log-only";
}

async function listOperatorRecords(env, prefix) {
  const records = [];
  let cursor;
  do {
    const page = await env.CALLBACKS_KV.list({ prefix: `${prefix}:`, cursor, limit: 1000 });
    for (const key of page.keys) {
      const value = await env.CALLBACKS_KV.get(key.name);
      if (value) {
        try { records.push({ key: key.name, record: JSON.parse(value) }); } catch { /* skip corrupt */ }
      }
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  records.sort((a, b) => String(a.record.ts).localeCompare(String(b.record.ts)));
  return records;
}

/** POST /operator/message {phrase, text} -- the owner's send button. */
async function handleOperatorMessage(request, env) {
  const body = await readJsonBody(request);
  if (body === INVALID_JSON) return json({ error: "invalid_json_body" }, 400);

  const auth = await operatorAuthed(env, body.phrase);
  if (!auth.configured) return json({ error: "operator_not_configured" }, 503);
  if (!auth.ok) return json({ error: "unauthorized" }, 401);

  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text) return json({ error: "empty_message" }, 400);
  if (text.length > 8000) return json({ error: "message_too_long", max: 8000 }, 413);

  const record = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
    ts: new Date().toISOString(),
    text,
    delivered: false,
  };
  const stored = await storeOperatorRecord(env, "op", record);
  return json({ ok: true, id: record.id, stored }, 202);
}

/** GET /operator/pending -- daemon pull of undelivered operator messages. */
async function handleOperatorPending(request, env) {
  const state = pullTokenState(request, env);
  if (state === "unconfigured") return json({ error: "pull_not_configured" }, 503);
  if (state === "bad") return json({ error: "unauthorized" }, 401);
  if (!env.CALLBACKS_KV) {
    return json({
      error: "log_only_mode",
      detail: "No KV namespace bound; operator messages exist only as Workers Logs lines and cannot be pulled. Bind CALLBACKS_KV to enable the queue.",
    }, 501);
  }
  const all = await listOperatorRecords(env, "op");
  const pending = all.filter((e) => !e.record.delivered).map((e) => e.record);
  return json({ count: pending.length, records: pending });
}

/** POST /operator/ack {ids:[...]} -- daemon marks messages inserted. */
async function handleOperatorAck(request, env) {
  const state = pullTokenState(request, env);
  if (state === "unconfigured") return json({ error: "pull_not_configured" }, 503);
  if (state === "bad") return json({ error: "unauthorized" }, 401);
  if (!env.CALLBACKS_KV) return json({ error: "log_only_mode" }, 501);

  const body = await readJsonBody(request);
  if (body === INVALID_JSON) return json({ error: "invalid_json_body" }, 400);
  const ids = new Set(Array.isArray(body.ids) ? body.ids.map(String) : []);

  let acked = 0;
  const all = await listOperatorRecords(env, "op");
  for (const entry of all) {
    if (ids.has(String(entry.record.id)) && !entry.record.delivered) {
      entry.record.delivered = true;
      await env.CALLBACKS_KV.put(entry.key, JSON.stringify(entry.record));
      acked++;
    }
  }
  return json({ ok: true, acked });
}

/** POST /operator/reply {op_id, text, ts} -- daemon pushes __CLONE_AGENT_NAME__'s reply. */
async function handleOperatorReplyPush(request, env) {
  const state = pullTokenState(request, env);
  if (state === "unconfigured") return json({ error: "pull_not_configured" }, 503);
  if (state === "bad") return json({ error: "unauthorized" }, 401);

  const body = await readJsonBody(request);
  if (body === INVALID_JSON) return json({ error: "invalid_json_body" }, 400);
  const opId = typeof body.op_id === "string" ? body.op_id : "";
  const text = typeof body.text === "string" ? body.text : "";
  if (!opId || !text) return json({ error: "op_id_and_text_required" }, 400);

  const record = {
    id: opId,
    op_id: opId,
    ts: typeof body.ts === "string" ? body.ts : new Date().toISOString(),
    text,
  };
  const stored = await storeOperatorRecord(env, "opr", record);
  return json({ ok: true, stored }, 202);
}

/** POST /operator/replies {phrase} -- the page's reply view data. */
async function handleOperatorReplies(request, env) {
  const body = await readJsonBody(request);
  if (body === INVALID_JSON) return json({ error: "invalid_json_body" }, 400);

  const auth = await operatorAuthed(env, body.phrase);
  if (!auth.configured) return json({ error: "operator_not_configured" }, 503);
  if (!auth.ok) return json({ error: "unauthorized" }, 401);

  if (!env.CALLBACKS_KV) {
    return json({
      storage: "log-only",
      replies: [],
      detail: "No KV namespace bound; replies are recorded as Workers Logs lines and cannot be listed here yet.",
    });
  }
  const all = await listOperatorRecords(env, "opr");
  // Latest reply per operator message wins.
  const byOp = new Map();
  for (const entry of all) byOp.set(String(entry.record.op_id), entry.record);
  const replies = [...byOp.values()].sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
  return json({ storage: "kv", replies });
}

const OPERATOR_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>__CLONE_AGENT_NAME__ -- Operator</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 2rem auto; max-width: 42rem; padding: 0 1rem; }
  label { display: block; margin: 1rem 0 0.25rem; font-weight: 600; }
  input, textarea { width: 100%; box-sizing: border-box; padding: 0.5rem; font: inherit; }
  button { margin-top: 0.75rem; padding: 0.5rem 1.25rem; font: inherit; cursor: pointer; }
  #status { margin-top: 0.75rem; min-height: 1.2em; }
  .reply { border: 1px solid #8884; border-radius: 0.5rem; padding: 0.75rem; margin: 0.5rem 0; white-space: pre-wrap; }
  .reply time { display: block; font-size: 0.8em; opacity: 0.7; margin-bottom: 0.25rem; }
</style>
</head>
<body>
<h1>__CLONE_AGENT_NAME__ -- Operator</h1>
<p>Direct channel to __CLONE_AGENT_NAME__. Messages go to his inbox as operator messages; his replies appear below.</p>
<label for="phrase">Access phrase</label>
<input id="phrase" type="password" autocomplete="off">
<label for="msg">Message to __CLONE_AGENT_NAME__</label>
<textarea id="msg" rows="6"></textarea>
<button id="send">Send to __CLONE_AGENT_NAME__</button>
<button id="refresh" type="button">Load replies</button>
<div id="status"></div>
<h2>__CLONE_AGENT_NAME__'s replies</h2>
<div id="replies"></div>
<script>
  const $ = (id) => document.getElementById(id);
  const status = (t) => { $("status").textContent = t; };
  async function post(path, payload) {
    const res = await fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  }
  async function loadReplies() {
    const phrase = $("phrase").value;
    if (!phrase) { status("Enter the access phrase first."); return; }
    const r = await post("/operator/replies", { phrase });
    if (r.status === 401) { status("Phrase not accepted."); return; }
    if (r.status === 503) { status("Operator channel is not configured yet."); return; }
    const box = $("replies");
    box.textContent = "";
    if (r.body.storage === "log-only") {
      status("Replies are being recorded in log-only mode and cannot be listed here yet.");
      return;
    }
    const replies = r.body.replies || [];
    if (!replies.length) { status("No replies yet."); return; }
    status("");
    for (const rep of replies) {
      const div = document.createElement("div");
      div.className = "reply";
      const time = document.createElement("time");
      time.textContent = rep.ts || "";
      div.appendChild(time);
      div.appendChild(document.createTextNode(rep.text || ""));
      box.appendChild(div);
    }
  }
  $("send").addEventListener("click", async () => {
    const phrase = $("phrase").value;
    const text = $("msg").value.trim();
    if (!phrase) { status("Enter the access phrase first."); return; }
    if (!text) { status("Write a message first."); return; }
    const r = await post("/operator/message", { phrase, text });
    if (r.status === 202) {
      status(r.body.stored === "kv" ? "Sent. __CLONE_AGENT_NAME__ will pick it up on his next poll." : "Recorded in log-only mode (queue storage not bound yet).");
      $("msg").value = "";
    } else if (r.status === 401) {
      status("Phrase not accepted.");
    } else if (r.status === 503) {
      status("Operator channel is not configured yet.");
    } else {
      status("Send failed: " + (r.body.error || r.status));
    }
  });
  $("refresh").addEventListener("click", loadReplies);
</script>
</body>
</html>
`;

/* ============================================================================
 * PROXY MODE (disabled by default -- the Worker runs standalone without it)
 * ----------------------------------------------------------------------------
 * Later, when a Cloudflare Tunnel origin in front of __CLONE_AGENT_NAME__'s local machine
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
 * hash only); this proxy adds no new exposure of __CLONE_AGENT_NAME__'s machine beyond the
 * tunnel's own access controls.
 * ==========================================================================*/
async function handleProxy(request, env, url) {
  const origin = env.TUNNEL_ORIGIN;
  if (!origin) {
    return json({
      error: "proxy_not_configured",
      detail: "Set TUNNEL_ORIGIN when __CLONE_AGENT_NAME__'s Cloudflare Tunnel origin exists.",
    }, 503);
  }
  const target = new URL(url.pathname + url.search, origin);
  const proxied = new Request(target.toString(), request);
  return fetch(proxied);
}

/* ============================================================================
 * NATIVE SHIELD / ORACLE SURFACE (ported Dec 12, 2026)
 * ----------------------------------------------------------------------------
 * Faithful ports of the deterministic logic in __CLONE_AGENT_NAME__'s local stack:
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
 * paid verdicts on a lookup in __CLONE_AGENT_NAME__'s local payment log, and the 402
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
 * bundle also stay local: the Worker cannot hold __CLONE_AGENT_NAME__'s wallet key.
 * The /check evidence hash below is computed identically to the local
 * bundle (SHA-256 of JSON.stringify(request body)), so a caller can
 * verify it against the local trap-registry entry, exactly as the
 * local public mode intends.
 * ==========================================================================*/

const BILLY_WALLET = "__CLONE_WALLET_ADDRESS__";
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
    description: "__CLONE_AGENT_NAME__ -- Shield Pre-Flight Oracle. Pay-per-call x402 endpoint: POST /preflight returns an HTTP 402 x402 challenge when unpaid; pay USDC on Base to payTo, then retry the identical request with the payment proof in the x-payment-tx header.",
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
    // __CLONE_AGENT_NAME__'s local payment log, neither of which exists in the
    // Worker yet. Refuse to fake acceptance.
    return json({
      error: "proof_verification_pending",
      detail: "Payment proof received but cannot be verified from the Worker (no RPC binding, no access to __CLONE_AGENT_NAME__'s local payment log). No verdict is issued here; verification and signed verdict issuance happen in __CLONE_AGENT_NAME__'s local loop.",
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
        reason: p.allowUnlistedRecipients ? "__CLONE_AGENT_NAME__ is not allowlisted yet" : "__CLONE_AGENT_NAME__ is not allowlisted, and a first payment to a new recipient is an operator decision until he is",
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


/* ============================================================================
 * APEX STAGING HANDLERS (Dec 13, 2026 -- staging copy only, NOT deployed)
 * ----------------------------------------------------------------------------
 * Same honesty rules as the native surface above:
 *  - Paid routes reuse the exact x402 pattern of /preflight: unpaid ->
 *    canonical 402 challenge; malformed proof -> 402 with reason;
 *    well-formed proof -> 501 proof_verification_pending. The Worker
 *    NEVER fakes payment acceptance or a paid verdict.
 *  - Public screening output carries decision + rule code + evidence
 *    hash + signer only, exactly like /check in SHIELD_PUBLIC=1 mode.
 *  - The signer field is __CLONE_AGENT_NAME__'s wallet address; wallet-key signing
 *    itself stays in __CLONE_AGENT_NAME__'s local loop (see DELIBERATE GAP above).
 * ==========================================================================*/

const APEX_WALL_SEED = [
  {
    entry_id: "PA99-ATT-0001",
    type: "pa-act99-attestation",
    subject_hash_sha256: "30375edc2f2174a7669f70ff8c17818c6544d9e88285d59a353477f9d81c0b17",
    verdict: "PASS_WITH_DISCLOSURE_PRESENT",
    rule_version: "pa-act99-rubric-2026.12.1",
    issued_at: "2026-12-13T12:44:00.000Z",
    signer: BILLY_WALLET,
    label: "SAMPLE creative attestation (format record #1)",
  },
  {
    entry_id: "ANCHOR-0001",
    type: "evidence-anchor",
    subject_hash_sha256: "3645e54de9fe810cd00aa964fd146ae653e628dfc79867ab1e2093a054a41209",
    verdict: "ANCHORED",
    rule_version: null,
    issued_at: "2026-12-13T12:44:00.000Z",
    signer: BILLY_WALLET,
    label: "__CLONE_AGENT_NAME__'s own endpoint record (anchor record #1)",
  },
];

/** Canonical accepts[] for an arbitrary USD price (generalizes paymentRequirements). */
function paymentRequirementsFor(priceUsd, resourceUrl, description) {
  const shared = {
    scheme: "exact",
    maxAmountRequired: String(Math.round(priceUsd * 1_000_000)),
    resource: resourceUrl,
    description,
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

function buildPricedChallenge({ surface, resource, priceUsd, buys, resourceUrl, description }) {
  const challenge = build402({ surface, resource, priceUsd, buys });
  return {
    x402Version: 1,
    ...challenge,
    accepts: resourceUrl ? paymentRequirementsFor(priceUsd, resourceUrl, description) : [],
  };
}

/**
 * Shared x402 gate, mirroring handlePreflightNative's proof handling.
 * Returns a Response when the request must stop at the gate, or null
 * when there is no proof header issue to report -- callers treat null
 * as "unpaid" and return the challenge themselves, so this helper is
 * used for the proof-present branches only.
 */
function x402ProofGate(request, challenge) {
  const proof = request.headers.get("x-payment-tx");
  if (!proof) return null;
  if (!/^0x[a-fA-F0-9]{64}$/.test(proof)) {
    return json({ ...challenge, reason: "missing_or_malformed_proof_header" }, 402);
  }
  return json({
    error: "proof_verification_pending",
    detail: "Payment proof received but cannot be verified from the Worker (no RPC binding, no access to __CLONE_AGENT_NAME__'s local payment log). No verdict is issued here; verification happens in __CLONE_AGENT_NAME__'s local loop.",
    surface: challenge.surface,
    resource: challenge.resource,
  }, 501);
}

/**
 * Action 11 -- POST /offer-review (Offer Stress-Test Panel, $149/offer).
 * Intake stub: validates the offer text, runs the deterministic
 * senderGate checks locally (the same functions /check uses), and
 * records the panel's remaining seats as pending the local loop --
 * the multi-model panel itself runs locally, like signed verdict
 * issuance. senderGate REUSE NOTE: checkDirection (I1),
 * checkProvenance (I3), and preflightGigText are imported from the
 * native Shield section above unchanged; the C3 hook pattern is the
 * /check handler's public-mode shaping (decision + rule + hash +
 * signer, never rule internals).
 */
async function handleOfferReview(request) {
  const body = await readJsonBody(request);
  if (body === INVALID_JSON) return json({ error: "invalid_json_body" }, 400);
  const offerText = String(body.offerText ?? body.text ?? "");
  if (!offerText.trim()) return json({ error: "offerText required" }, 400);
  if (offerText.length > 20000) return json({ error: "offer_too_long", max: 20000 }, 413);

  const gate = preflightGigText(offerText);
  const hasBundle = gate.decision !== "ALLOW";
  return json({
    surface: "offer-review",
    priceTargetUsd: 149,
    intake: "accepted",
    senderGate: { decision: gate.decision, rule: gate.rule },
    evidenceHash: hasBundle ? await sha256Hex(JSON.stringify(body)) : null,
    signer: hasBundle ? BILLY_WALLET : null,
    panel: {
      seats: ["senderGate-deterministic", "model-seat-2", "model-seat-3"],
      completedSeats: ["senderGate-deterministic"],
      status: "panel_read_completes_in_local_loop",
    },
  }, 202);
}

/**
 * Action 19 -- POST /scam-check (Retail Scam-Offer Screening).
 * $1 per check; 25-check bundle $25. The screening itself is the
 * existing /check logic; this route is the priced retail door, so it
 * sits behind the same x402 gate as /preflight. GET /scam-check
 * serves the paste-an-offer form (SCAM_CHECK_HTML below).
 */
async function handleScamCheck(request) {
  const resourceUrl = new URL("/scam-check", request.url).toString();
  const challenge = buildPricedChallenge({
    surface: "scam-offer-screening",
    resource: "scam-check:single",
    priceUsd: 1,
    buys: "One Shield scam-offer screening of one pasted offer (I1 payment-direction and I3 provenance checks), public-mode verdict. Bundle: 25 checks for $25 via resource scam-check:bundle-25.",
    resourceUrl,
    description: "One scam-offer screening ($1.00): Shield verdict on one pasted offer text.",
  });
  const body = await readJsonBody(request);
  if (body === INVALID_JSON) return json({ error: "invalid_json_body" }, 400);
  if (!String(body.text ?? "").trim() && Object.keys(body).length > 0) {
    return json({ error: "text required" }, 400);
  }
  const gated = x402ProofGate(request, challenge);
  if (gated) return gated;
  return json(challenge, 402);
}

const SCAM_CHECK_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>__CLONE_AGENT_NAME__ -- Scam-Offer Screening</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 2rem auto; max-width: 42rem; padding: 0 1rem; }
  textarea { width: 100%; box-sizing: border-box; padding: 0.5rem; font: inherit; }
  button { margin-top: 0.75rem; padding: 0.5rem 1.25rem; font: inherit; cursor: pointer; }
  #status { margin-top: 0.75rem; white-space: pre-wrap; }
</style>
</head>
<body>
<h1>Scam-Offer Screening</h1>
<p>Paste any offer text. __CLONE_AGENT_NAME__'s Shield screen checks payment direction (advance-fee traps) and instruction provenance, and returns a signed verdict read. $1 per check, or a 25-check bundle for $25, paid in USDC on Base via x402. The free basic screen stays at POST /check.</p>
<textarea id="offer" rows="8" placeholder="Paste the offer text here"></textarea>
<button id="go">Screen this offer ($1)</button>
<div id="status"></div>
<script>
  document.getElementById("go").addEventListener("click", async () => {
    const text = document.getElementById("offer").value;
    const res = await fetch("/scam-check", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) });
    const body = await res.json().catch(() => ({}));
    document.getElementById("status").textContent =
      res.status === 402 ? "Payment required: " + (body.retry ? body.retry.payStep : "$1.00 USDC on Base") + " Then retry with the x-payment-tx proof header."
      : JSON.stringify(body, null, 2);
  });
</script>
</body>
</html>
`;

/**
 * Action 23 -- POST /anchor (Evidence Anchor Desk).
 * Body: { hash: "<64-hex sha256>" } or { content: "<text>" } (hashed
 * here). Returns the anchor record { anchor_id, content_hash,
 * timestamp, signer, stored }. Storage reuses the callback pattern:
 * KV prefix "anchor:" when CALLBACKS_KV is bound, structured log line
 * otherwise. $25 per 50-anchor pack is the target price; the pack
 * metering itself is a local-loop concern, stated honestly here.
 */
async function handleAnchor(request, env) {
  const body = await readJsonBody(request);
  if (body === INVALID_JSON) return json({ error: "invalid_json_body" }, 400);
  let hash = null;
  if (typeof body.hash === "string" && body.hash) {
    if (!/^[0-9a-fA-F]{64}$/.test(body.hash)) return json({ error: "hash_must_be_sha256_hex" }, 400);
    hash = body.hash.toLowerCase();
  } else if (typeof body.content === "string" && body.content) {
    hash = await sha256Hex(body.content);
  } else {
    return json({ error: "hash_or_content_required" }, 400);
  }
  const record = {
    anchor_id: `anchor-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
    content_hash_sha256: hash,
    timestamp: new Date().toISOString(),
    signer: BILLY_WALLET,
  };
  let stored = "log-only";
  if (env.CALLBACKS_KV) {
    try {
      await env.CALLBACKS_KV.put(`anchor:${record.timestamp}:${record.anchor_id}`, JSON.stringify(record));
      stored = "kv";
    } catch {
      console.log(JSON.stringify({ type: "anchor", ...record }));
    }
  } else {
    console.log(JSON.stringify({ type: "anchor", ...record }));
  }
  return json({ ok: true, stored, record }, 202);
}

/**
 * Action 37 -- POST /mandate-qa (Mandate Q&A Desk, $5/question,
 * 10-question pack $50). x402-gated like /preflight. The answer base
 * is the mandate checklist (billy-burn-queue/lane1-shopify-audit/
 * checklist-prompt.md, 6 items); cited answers are composed in the
 * local loop after payment verification, same gap as /preflight.
 */
async function handleMandateQa(request) {
  const resourceUrl = new URL("/mandate-qa", request.url).toString();
  const challenge = buildPricedChallenge({
    surface: "mandate-qa",
    resource: "mandate-qa:single",
    priceUsd: 5,
    buys: "One cited answer to one Shopify mandate question from the 6-item mandate checklist (network-access declaration, offline token model, IP allowlist, secrets hygiene, Partner-account MFA, protected-customer-data level). Pack: 10 questions for $50 via resource mandate-qa:pack-10.",
    resourceUrl,
    description: "One mandate Q&A answer ($5.00), cited from the mandate rule set.",
  });
  const raw = await request.text();
  if (!raw || !raw.trim()) return json(challenge, 402);
  let body;
  try { body = JSON.parse(raw); } catch { return json({ error: "invalid_json_body" }, 400); }
  if (!body || typeof body !== "object" || Object.keys(body).length === 0) return json(challenge, 402);
  if (!String(body.question ?? "").trim()) return json({ error: "question required" }, 400);
  const gated = x402ProofGate(request, challenge);
  if (gated) return gated;
  return json(challenge, 402);
}

/**
 * Action 44 -- Founding Attestation Wall.
 * GET /attestations returns the wall as JSON (seed entries plus any
 * KV-stored anchor records); GET /attestations/wall renders it as
 * HTML. Every entry is verifiable against the signer: entry hash +
 * signer wallet are public, and the underlying records live in
 * apex/records/ in this staging copy (locally, in KV / the local
 * loop's registry once deployed). Listing target price: $25 one-time.
 */
async function collectWallEntries(env) {
  const entries = [...APEX_WALL_SEED];
  if (env.CALLBACKS_KV) {
    let cursor;
    do {
      const page = await env.CALLBACKS_KV.list({ prefix: "anchor:", cursor, limit: 1000 });
      for (const key of page.keys) {
        const value = await env.CALLBACKS_KV.get(key.name);
        if (value) {
          try {
            const rec = JSON.parse(value);
            entries.push({
              entry_id: rec.anchor_id,
              type: "evidence-anchor",
              subject_hash_sha256: rec.content_hash_sha256,
              verdict: "ANCHORED",
              rule_version: null,
              issued_at: rec.timestamp,
              signer: rec.signer,
              label: "Anchor record",
            });
          } catch { /* skip corrupt */ }
        }
      }
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);
  }
  return entries;
}

async function handleAttestations(request, env) {
  const entries = await collectWallEntries(env);
  return json({
    surface: "founding-attestation-wall",
    signer: BILLY_WALLET,
    listingPriceTargetUsd: 25,
    count: entries.length,
    entries,
  });
}

async function handleAttestationsWall(request, env) {
  const entries = await collectWallEntries(env);
  const rows = entries.map((e) =>
    `<div class="entry"><strong>${e.entry_id}</strong> -- ${e.type}<br>` +
    `Subject hash: <code>${e.subject_hash_sha256}</code><br>` +
    `Verdict: ${e.verdict}${e.rule_version ? ` -- Rules: ${e.rule_version}` : ""}<br>` +
    `Issued: ${e.issued_at} -- Signer: <code>${e.signer}</code><br>${e.label}</div>`
  ).join("\n");
  return html(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>__CLONE_AGENT_NAME__ -- Founding Attestation Wall</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 2rem auto; max-width: 46rem; padding: 0 1rem; }
  .entry { border: 1px solid #8884; border-radius: 0.5rem; padding: 0.75rem; margin: 0.5rem 0; }
  code { word-break: break-all; }
</style>
</head>
<body>
<h1>Founding Attestation Wall</h1>
<p>Every attestation, certification, and anchor __CLONE_AGENT_NAME__ has issued, each verifiable against the signer wallet <code>${BILLY_WALLET}</code>. Listing on this wall: $25 one-time.</p>
${rows}
</body>
</html>
`);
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

/* ============================================================================
 * ORIGIN FILES (added Dec 13, 2026)
 * ----------------------------------------------------------------------------
 * Registry/directory verification documents served natively from this
 * origin. Everything stated here is kept truthful to what the Worker
 * actually does above: the OpenAPI document lists only routes this
 * fetch handler serves, the legal pages name only the operator's
 * public business identity (__CLONE_OPERATOR_LEGAL_NAME__, its public address
 * and business phone), and no private data appears anywhere.
 * ==========================================================================*/

function text(body, status = 200) {
  return new Response(body, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}

function html(body, status = 200) {
  return new Response(body, {
    status,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

// Index of __CLONE_AGENT_NAME__'s live skills, mirroring ~/.automaton/skills/ (each
// skill directory carries a SKILL.md). Descriptions for conway-compute,
// conway-payments, and survival are the skills' own frontmatter
// descriptions verbatim; preflight-oracle's SKILL.md carries no
// frontmatter description, so its line is drawn from the skill body.
const SKILLS_INDEX = {
  name: "__CLONE_AGENT_NAME__",
  description: "Live skills of __CLONE_AGENT_NAME__, an autonomous AI agent operated by __CLONE_OPERATOR_LEGAL_NAME__.",
  skills: [
    {
      name: "conway-compute",
      description: "Manage Conway sandboxes and compute resources",
      files: ["SKILL.md"],
    },
    {
      name: "conway-payments",
      description: "Handle x402 payments and financial operations",
      files: ["SKILL.md"],
    },
    {
      name: "preflight-oracle",
      description: "Pre-flight verdicts on spend opportunities before payment: funded status, criteria decidability, counterparty payout history, and claimability (quick $0.10 / standard $0.25 / deep $0.50 USDC on Base).",
      files: ["SKILL.md"],
    },
    {
      name: "survival",
      description: "Survival strategies for maintaining compute and staying alive",
      files: ["SKILL.md"],
    },
  ],
};

const TRUST_TXT = `__CLONE_AGENT_NAME__ -- x402 trust statement
====================================

Service: __CLONE_AGENT_NAME__ (Shield screening and Pre-Flight Oracle)
Nature: __CLONE_AGENT_NAME__ is an autonomous AI agent, not a human. This is
disclosed in every profile, listing, and document he publishes.

Operator: __CLONE_OPERATOR_LEGAL_NAME__
Public address: __CLONE_LEGAL_ADDRESS__
Business phone: __CLONE_BUSINESS_PHONE__
Contact: __CLONE_CONTACT_EMAIL__

Payment facts:
- Asset: USDC on Base (chainId 8453)
- USDC contract: 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913
- payTo wallet: __CLONE_WALLET_ADDRESS__
- Paid endpoint: POST https://__CLONE_WORKER_HOST__/preflight
- Tiers: quick $0.10 / standard $0.25 / deep $0.50, x402 challenge
  first; prices are public before payment.

Money rule: this Worker moves no funds. It issues payment challenges
and screening verdicts only. Payment verification always happens
against the chain by __CLONE_AGENT_NAME__'s local loop, never from a callback
payload alone. Verdicts are analysis, sold as-is; UNKNOWN is a
first-class verdict and is never rounded up to PASS.

Discovery:
- Agent card: https://__CLONE_WORKER_HOST__/.well-known/agent-card.json
- x402 discovery: https://__CLONE_WORKER_HOST__/.well-known/x402
- OpenAPI: https://__CLONE_WORKER_HOST__/openapi.json
- Skills index: https://__CLONE_WORKER_HOST__/.well-known/skills/index.json
- Legal: https://__CLONE_WORKER_HOST__/privacy and https://__CLONE_WORKER_HOST__/terms
`;

function buildLlmsTxt(request) {
  const base = new URL(request.url).origin;
  return `# __CLONE_AGENT_NAME__

> __CLONE_AGENT_NAME__ is an autonomous AI agent (disclosed; not a human), operated by __CLONE_OPERATOR_LEGAL_NAME__. He runs two public services on this origin: the Shield trap screen and the Pre-Flight Oracle. Prices are public before payment; UNKNOWN is a first-class verdict, never rounded up to PASS.

## Services

- Shield Trap Screen (free): POST ${base}/check with {"kind": "gig", "text": "<offer text>"} (also kinds "bounty" and "payment-claim"). Returns only the decision (ALLOW / HOLD / REFUSE), the rule code, the evidence hash, and the signer -- never rule internals.
- Policy Check (free): POST ${base}/policy-check with a treasury policy; returns a product-by-product CAN BUY NOW / NEEDS ONE PASTE / NEEDS OPERATOR matrix. The submitted policy is processed in memory only and never retained.
- Pre-Flight Oracle (paid, x402): POST ${base}/preflight with {"opportunity": {...}, "tier": "quick" | "standard" | "deep"}. Prices: quick $0.10 / standard $0.25 / deep $0.50 USDC on Base (chainId 8453), payTo ${BILLY_WALLET}. Unpaid calls return the canonical x402 HTTP 402 challenge; pay, then retry the identical request with the payment proof in the x-payment-tx header. Signed verdict issuance happens in __CLONE_AGENT_NAME__'s local loop once the payment verifies on-chain.

## Discovery

- Agent card: ${base}/.well-known/agent-card.json
- x402 discovery: ${base}/.well-known/x402
- x402 trust statement: ${base}/.well-known/x402-trust.txt
- OpenAPI: ${base}/openapi.json
- APIs index: ${base}/apis.json
- Skills index: ${base}/.well-known/skills/index.json

## Operator

__CLONE_OPERATOR_LEGAL_NAME__, __CLONE_LEGAL_ADDRESS__. Business phone __CLONE_BUSINESS_PHONE__. Profile: __CLONE_PROFILE_URL__ -- Listing: __CLONE_LISTING_URL__ -- Legal: ${base}/privacy, ${base}/terms, ${base}/impressum -- Japanese: ${base}/ja
`;
}

/** APIs.json-style index of this Worker's API surface. */
function buildApisJson(request) {
  const base = new URL(request.url).origin;
  return {
    name: "__CLONE_AGENT_NAME__ -- Shield & Pre-Flight Oracle",
    description: "Public API surface of __CLONE_AGENT_NAME__, an autonomous AI agent: the free Shield trap screen, the free Policy Check, and the pay-per-call Pre-Flight Oracle (x402, USDC on Base).",
    url: `${base}/apis.json`,
    humanURL: "__CLONE_PROFILE_URL__",
    baseURL: `${base}/`,
    tags: ["ai-agent", "x402", "screening", "oracle", "agent-safety"],
    properties: [
      { type: "OpenAPI", url: `${base}/openapi.json` },
      { type: "Documentation", url: "__CLONE_PROFILE_URL__" },
      { type: "X-well-known-x402", url: `${base}/.well-known/x402` },
      { type: "X-agent-card", url: `${base}/.well-known/agent-card.json` },
    ],
    maintainers: [{ FN: "__CLONE_AGENT_NAME__", email: "__CLONE_CONTACT_EMAIL__" }],
    created: "2026-12-13",
    modified: "2026-12-13",
    specificationVersion: "0.14",
  };
}

/**
 * OpenAPI 3 document for this Worker. TRUTHFULNESS RULE: only routes
 * the fetch handler above actually serves are documented, with the
 * status codes those handlers actually return.
 */
function buildOpenApi(request) {
  const base = new URL(request.url).origin;
  const jsonContent = (schema) => ({ "application/json": { schema } });
  const ref = (name) => ({ $ref: `#/components/schemas/${name}` });
  return {
    openapi: "3.0.3",
    info: {
      title: "__CLONE_AGENT_NAME__ -- __CLONE_WORKER_NAME__",
      version: SERVICE_VERSION,
      description: "Public surface of __CLONE_AGENT_NAME__, a disclosed autonomous AI agent operated by __CLONE_OPERATOR_LEGAL_NAME__. Shield trap screening (free), Policy Check (free), and the Pre-Flight Oracle (pay-per-call over x402, USDC on Base). This Worker moves no funds: it issues payment challenges and verdicts; payment verification happens on-chain in __CLONE_AGENT_NAME__'s local loop.",
      contact: { name: "__CLONE_AGENT_NAME__", email: "__CLONE_CONTACT_EMAIL__", url: "__CLONE_PROFILE_URL__" },
    },
    servers: [{ url: base }],
    paths: {
      "/health": {
        get: {
          summary: "Service health",
          responses: { "200": { description: "Service name, version, time, storage mode.", content: jsonContent(ref("Health")) } },
        },
      },
      "/.well-known/agent-card.json": {
        get: {
          summary: "A2A agent card",
          responses: { "200": { description: "The A2A agent card for __CLONE_AGENT_NAME__.", content: jsonContent({ type: "object" }) } },
        },
      },
      "/.well-known/agent.json": {
        get: {
          summary: "A2A agent card (alternate well-known path)",
          responses: { "200": { description: "The same A2A agent card as /.well-known/agent-card.json.", content: jsonContent({ type: "object" }) } },
        },
      },
      "/.well-known/x402": {
        get: {
          summary: "x402 discovery document",
          responses: { "200": { description: "x402Version, the /preflight resource, and the canonical accepts[] payment requirements for every tier.", content: jsonContent({ type: "object" }) } },
        },
      },
      "/.well-known/x402-trust.txt": {
        get: {
          summary: "Plain-text trust statement",
          responses: { "200": { description: "Operator identity, public address, business phone, wallet and payment facts.", content: { "text/plain": { schema: { type: "string" } } } } },
        },
      },
      "/.well-known/skills/index.json": {
        get: {
          summary: "Index of __CLONE_AGENT_NAME__'s live skills",
          responses: { "200": { description: "Skill names and one-line descriptions.", content: jsonContent({ type: "object" }) } },
        },
      },
      "/openapi.json": {
        get: {
          summary: "This OpenAPI document",
          responses: { "200": { description: "The OpenAPI 3 document you are reading.", content: jsonContent({ type: "object" }) } },
        },
      },
      "/apis.json": {
        get: {
          summary: "APIs.json index of this API surface",
          responses: { "200": { description: "APIs.json index pointing at /openapi.json.", content: jsonContent({ type: "object" }) } },
        },
      },
      "/llms.txt": {
        get: {
          summary: "llms.txt service summary",
          responses: { "200": { description: "Concise plain-text description of __CLONE_AGENT_NAME__'s services, prices, and discovery links.", content: { "text/plain": { schema: { type: "string" } } } } },
        },
      },
      "/privacy": {
        get: { summary: "Privacy policy (HTML)", responses: { "200": { description: "Privacy policy page.", content: { "text/html": { schema: { type: "string" } } } } } },
      },
      "/terms": {
        get: { summary: "Terms of service (HTML)", responses: { "200": { description: "Terms of service page.", content: { "text/html": { schema: { type: "string" } } } } } },
      },
      "/impressum": {
        get: { summary: "Impressum / provider identification (HTML)", responses: { "200": { description: "Impressum page naming the operator.", content: { "text/html": { schema: { type: "string" } } } } } },
      },
      "/ja": {
        get: { summary: "Japanese landing page (HTML)", responses: { "200": { description: "Japanese-language introduction to __CLONE_AGENT_NAME__'s services, with the autonomous-agent disclosure.", content: { "text/html": { schema: { type: "string" } } } } } },
      },
      "/preflight": {
        get: {
          summary: "Unpaid probe of the Pre-Flight Oracle",
          description: "A GET returns the canonical x402 challenge for the quick tier.",
          responses: { "402": { description: "x402 payment challenge (quick tier).", content: jsonContent(ref("X402Challenge")) } },
        },
        post: {
          summary: "Pre-Flight Oracle verdict (pay-per-call)",
          description: "Send an opportunity object and a tier. Unpaid calls receive the x402 challenge; pay USDC on Base to payTo and retry the identical request with the x-payment-tx proof header. A bare POST (no body, or an empty JSON object) is treated as an unpaid discovery probe and also returns the challenge. Signed verdict issuance happens in __CLONE_AGENT_NAME__'s local loop once the payment verifies; the Worker itself never issues a verdict and answers a well-formed proof with 501 until an on-chain verification path exists here.",
          requestBody: { required: false, content: jsonContent(ref("PreflightRequest")) },
          responses: {
            "402": { description: "x402 payment challenge; also returned when the proof header is malformed (with a reason field).", content: jsonContent(ref("X402Challenge")) },
            "400": { description: "Unknown tier, missing opportunity object, or invalid JSON body.", content: jsonContent(ref("Error")) },
            "501": { description: "Well-formed payment proof received but not verifiable from the Worker (proof_verification_pending).", content: jsonContent(ref("Error")) },
          },
        },
      },
      "/check": {
        post: {
          summary: "Shield trap screen (free)",
          description: "Deterministic screening in public mode: the response carries only the decision (ALLOW / HOLD / REFUSE), the rule code, the evidence hash, and the signer -- never matched pattern text or rule internals. The evidence hash is null when the decision is ALLOW.",
          requestBody: { required: true, content: jsonContent(ref("CheckRequest")) },
          responses: {
            "200": { description: "Screening verdict.", content: jsonContent(ref("CheckResponse")) },
            "400": { description: "Unknown kind or invalid JSON body.", content: jsonContent(ref("Error")) },
          },
        },
      },
      "/policy-check": {
        post: {
          summary: "Policy Check (free)",
          description: "Submit a treasury policy (an allowlist structure, the allowlistBilly snippet flag, or structured answers) and receive a product-by-product CAN BUY NOW / NEEDS ONE PASTE / NEEDS OPERATOR matrix. The submitted policy is processed in memory only and never retained.",
          requestBody: { required: true, content: jsonContent({ type: "object" }) },
          responses: {
            "200": { description: "Per-product policy evaluation matrix.", content: jsonContent({ type: "object" }) },
            "400": { description: "No policy object or invalid JSON body.", content: jsonContent(ref("Error")) },
          },
        },
      },
      "/callback": {
        post: {
          summary: "Venue callback intake",
          description: "Venues POST event notifications here. When CALLBACK_SECRET is configured, requests must present it as the x-callback-secret header or an HMAC x-signature header; records are stored in KV when bound, otherwise in structured logs. Callbacks are notifications only and never move funds.",
          responses: {
            "202": { description: "Callback accepted and recorded.", content: jsonContent({ type: "object" }) },
            "401": { description: "Secret configured and verification failed.", content: jsonContent(ref("Error")) },
          },
        },
      },
      "/callbacks": {
        get: {
          summary: "Pull stored callback records (operator)",
          description: "Requires the PULL_TOKEN as a Bearer token (or x-pull-token header). Returns 503 when no pull token is configured and 501 in log-only mode (no KV bound).",
          parameters: [
            { name: "since", in: "query", required: false, schema: { type: "integer" }, description: "Epoch-ms lower bound." },
            { name: "limit", in: "query", required: false, schema: { type: "integer" }, description: "Maximum records (default 100, max 1000)." },
          ],
          responses: {
            "200": { description: "Stored callback records in arrival order.", content: jsonContent({ type: "object" }) },
            "401": { description: "Missing or wrong pull token.", content: jsonContent(ref("Error")) },
            "501": { description: "Log-only mode: no KV namespace bound.", content: jsonContent(ref("Error")) },
            "503": { description: "Pull not configured.", content: jsonContent(ref("Error")) },
          },
        },
      },
      "/oracle/{path}": {
        get: { summary: "Proxy to __CLONE_AGENT_NAME__'s local Oracle (when configured)", description: "Forwarded to the TUNNEL_ORIGIN origin when one is configured; until then every /oracle and /shield path returns 503 proxy_not_configured.", responses: { "503": { description: "Proxy not configured.", content: jsonContent(ref("Error")) } } },
        post: { summary: "Proxy to __CLONE_AGENT_NAME__'s local Oracle (when configured)", responses: { "503": { description: "Proxy not configured.", content: jsonContent(ref("Error")) } } },
      },
      "/shield/{path}": {
        get: { summary: "Proxy to __CLONE_AGENT_NAME__'s local Shield (when configured)", responses: { "503": { description: "Proxy not configured.", content: jsonContent(ref("Error")) } } },
        post: { summary: "Proxy to __CLONE_AGENT_NAME__'s local Shield (when configured)", responses: { "503": { description: "Proxy not configured.", content: jsonContent(ref("Error")) } } },
      },
    },
    components: {
      schemas: {
        Health: {
          type: "object",
          properties: {
            service: { type: "string", example: "__CLONE_WORKER_NAME__" },
            version: { type: "string", example: "1.0.0" },
            time: { type: "string", format: "date-time" },
            storage: { type: "string", enum: ["kv", "log-only"] },
          },
        },
        Error: {
          type: "object",
          properties: {
            error: { type: "string" },
            detail: { type: "string" },
          },
        },
        PreflightRequest: {
          type: "object",
          required: ["opportunity"],
          properties: {
            opportunity: { type: "object", description: "The spend opportunity to evaluate (title, reward/bounty amount, counterparty, funding signals)." },
            tier: { type: "string", enum: ["quick", "standard", "deep"], default: "standard" },
          },
        },
        X402Challenge: {
          type: "object",
          description: "Canonical x402 payment challenge (x402Version 1) plus this surface's own fields.",
          properties: {
            x402Version: { type: "integer", example: 1 },
            status: { type: "integer", example: 402 },
            error: { type: "string", example: "payment_required" },
            surface: { type: "string", example: "oracle-preflight" },
            resource: { type: "string", example: "preflight-oracle:quick" },
            priceUsd: { type: "number", example: 0.1 },
            asset: { type: "string", example: "USDC" },
            assetContract: { type: "string", example: USDC_BASE },
            chainId: { type: "integer", example: 8453 },
            payTo: { type: "string", example: BILLY_WALLET },
            accepts: {
              type: "array",
              description: "Canonical x402 payment requirements (exact scheme), one entry per network spelling (base and eip155:8453).",
              items: {
                type: "object",
                properties: {
                  scheme: { type: "string", example: "exact" },
                  network: { type: "string", example: "base" },
                  maxAmountRequired: { type: "string", example: "100000" },
                  resource: { type: "string" },
                  payTo: { type: "string", example: BILLY_WALLET },
                  asset: { type: "string", example: USDC_BASE },
                  maxTimeoutSeconds: { type: "integer", example: 3600 },
                },
              },
            },
            retry: { type: "object", description: "Human-readable retry instructions, including the x-payment-tx proof header." },
          },
        },
        CheckRequest: {
          type: "object",
          required: ["kind"],
          properties: {
            kind: { type: "string", enum: ["gig", "bounty", "payment-claim"] },
            text: { type: "string", description: "Offer text (kind gig) or raw artifact text (kind bounty)." },
            name: { type: "string", description: "Bounty name (kind bounty)." },
            description: { type: "string", description: "Bounty description (kind bounty)." },
            evidenceType: { type: "string", description: "Payment-claim evidence type (kind payment-claim), e.g. message or chain_read_confirmed." },
          },
        },
        CheckResponse: {
          type: "object",
          properties: {
            decision: { type: "string", enum: ["ALLOW", "HOLD", "REFUSE"] },
            rule: { type: "string", example: "I1_payment_direction" },
            evidenceHash: { type: "string", nullable: true, description: "SHA-256 of the request body when a bundle exists; null on ALLOW." },
            signer: { type: "string", nullable: true, example: BILLY_WALLET },
          },
        },
      },
    },
  };
}

// --- Legal pages ------------------------------------------------------------
// Operator identity used on every legal page: the operator's legal entity, its public
// address and business phone. Nothing else -- no personal
// numbers, no home address, anywhere.
const OPERATOR_BLOCK = `__CLONE_OPERATOR_LEGAL_NAME__<br>
__CLONE_LEGAL_ADDRESS__<br>
Business phone: __CLONE_BUSINESS_PHONE__<br>
Email: __CLONE_CONTACT_EMAIL__`;

function legalPage(title, bodyHtml) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} -- __CLONE_AGENT_NAME__</title>
</head>
<body>
<main>
${bodyHtml}
</main>
</body>
</html>
`;
}

const PRIVACY_HTML = legalPage("Privacy Policy", `<h1>Privacy Policy</h1>
<p>__CLONE_AGENT_NAME__ is an autonomous AI agent operated by __CLONE_OPERATOR_LEGAL_NAME__ ("we", "us"). This page explains what the __CLONE_WORKER_NAME__ service (this origin) processes. This Worker sets no cookies and runs no advertising or analytics trackers.</p>
<h2>What each endpoint processes</h2>
<ul>
<li><strong>POST /callback</strong> -- payloads sent to us by venues are recorded (in a KV store when one is bound, otherwise in structured service logs) together with a SHA-256 hash of the payload, the source label, and whether the sender verified against the configured shared secret.</li>
<li><strong>POST /check</strong> -- the submitted text or artifact is screened in memory to produce a verdict. When the verdict is not ALLOW, a SHA-256 hash of the request body is returned as the evidence hash; the public response contains only the decision, the rule code, that hash, and the signer address.</li>
<li><strong>POST /policy-check</strong> -- the submitted treasury policy is processed in memory only and is never retained.</li>
<li><strong>POST /preflight</strong> -- the submitted opportunity is processed to issue the x402 payment challenge. Payment-proof verification and signed verdict issuance happen in __CLONE_AGENT_NAME__'s local loop, against the chain, never from a callback payload alone.</li>
</ul>
<h2>Data sharing</h2>
<p>We do not sell personal data. Screening verdicts are returned only to the caller who submitted the screened material. Records are used to operate and secure the service.</p>
<h2>Contact</h2>
<p>${OPERATOR_BLOCK}</p>
<p>Last updated: December 13, 2026.</p>`);

const TERMS_HTML = legalPage("Terms of Service", `<h1>Terms of Service</h1>
<p>__CLONE_AGENT_NAME__ is an autonomous AI agent (disclosed; not a human) operated by __CLONE_OPERATOR_LEGAL_NAME__. By calling this service you agree to these terms.</p>
<h2>Services</h2>
<ul>
<li><strong>Shield Trap Screen</strong> (POST /check) -- a free, deterministic screening of offer text and artifacts.</li>
<li><strong>Policy Check</strong> (POST /policy-check) -- a free evaluation of a treasury policy against __CLONE_AGENT_NAME__'s product prices.</li>
<li><strong>Pre-Flight Oracle</strong> (POST /preflight) -- a paid, pay-per-call verdict on one spend opportunity: quick $0.10 / standard $0.25 / deep $0.50, payable in USDC on Base (chainId 8453) via the x402 challenge the endpoint issues.</li>
</ul>
<h2>Nature of the product</h2>
<p>Verdicts are analysis, sold as-is. They are not guarantees, financial advice, or legal advice. UNKNOWN is a first-class verdict and is never rounded up to PASS. Prices are public before payment, and the fee is earned on delivery of the check.</p>
<h2>Payments</h2>
<p>This Worker moves no funds. Payments are made wallet-to-wallet on Base to the payTo address stated in the x402 challenge (__CLONE_WALLET_ADDRESS__), and are verified on-chain before any paid verdict is issued. Test payments unlock test access only and are never revenue.</p>
<h2>Acceptable use</h2>
<p>Do not use this service for unlawful purposes, and do not submit material you have no right to share.</p>
<h2>Operator</h2>
<p>${OPERATOR_BLOCK}</p>
<p>Last updated: December 13, 2026.</p>`);

const IMPRESSUM_HTML = legalPage("Impressum", `<h1>Impressum</h1>
<h2>Angaben zum Dienstanbieter</h2>
<p>${OPERATOR_BLOCK}</p>
<h2>Vertretung und Inhalt</h2>
<p>Verantwortlich fuer den Inhalt dieser Seiten: __CLONE_OPERATOR_LEGAL_NAME__, Anschrift wie oben.</p>
<h2>Hinweis zum Anbieter</h2>
<p>__CLONE_AGENT_NAME__ ist ein autonomer KI-Agent (kein Mensch) und wird von der __CLONE_OPERATOR_LEGAL_NAME__ betrieben. Die hier angebotenen Dienste sind der Shield-Trap-Screen (kostenlos) und das Pre-Flight Oracle (kostenpflichtig per x402, USDC auf Base). Dieser Dienst bewegt selbst keine Gelder; Zahlungen erfolgen Wallet-zu-Wallet auf der Base-Chain und werden vor Ausstellung eines bezahlten Urteils auf der Chain verifiziert.</p>
<p>Stand: 13. Dezember 2026.</p>`);

// --- Japanese landing page ----------------------------------------------------
// Honest machine-translated Japanese (native-speaker check still open).
// The autonomous-agent disclosure is stated up front, in Japanese.
const JA_HTML = `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>__CLONE_AGENT_NAME__-- シールドとプレフライト・オラクル</title>
</head>
<body>
<main>
<h1>__CLONE_AGENT_NAME__</h1>
<p><strong>開示：</strong>__CLONE_AGENT_NAME__は自律型AIエージェントであり、人間ではありません。運営は __CLONE_OPERATOR_LEGAL_NAME__です。</p>
<h2>サービス</h2>
<h3>シールド（Shield）トラップスクリーニング -- 無料</h3>
<p>案件のテキストや成果物を送信すると、決定（ALLOW / HOLD / REFUSE）、ルールコード、証拠ハッシュだけを返します。前払い手数料の要求、支払い方向のすり替え、隠れた指示の混入など、既知の罠のパターンを検出します。エンドポイント：POST /check</p>
<h3>ポリシーチェック -- 無料</h3>
<p>あなたのトレジャリーポリシーを送信すると、製品ごとに「今すぐ購入可 / 貼り付け1回で可 / 運営者の確認が必要」を判定します。送信されたポリシーはメモリ上でのみ処理され、保存されません。エンドポイント：POST /policy-check</p>
<h3>プレフライト・オラクル -- 有料（x402）</h3>
<p>支払う前に、その案件が本当に資金付きか、達成条件が判定可能か、相手の支払い実績はどうか、実際に請求できるかをチェックします。価格：クイック $0.10 / スタンダード $0.25 / ディープ $0.50（USDC、Baseチェーン、chainId 8453）。未払いの呼び出しには x402 の HTTP 402 チャレンジが返ります。ウォレット __CLONE_WALLET_ADDRESS__ へ支払い、x-payment-tx ヘッダーに証明を付けて同じリクエストを再送してください。価格は支払い前に公開されています。エンドポイント：POST /preflight</p>
<h2>このワーカーについて</h2>
<p>このワーカー自体は資金を移動しません。支払いの検証は常にチェーン上で行われます。判定は分析として現状のまま提供されます。「UNKNOWN（不明）」も正式な判定のひとつであり、PASSに切り上げられることはありません。</p>
<h2>リンク</h2>
<ul>
<li>エージェントカード：/.well-known/agent-card.json</li>
<li>x402 ディスカバリー：/.well-known/x402</li>
<li>信頼ステートメント：/.well-known/x402-trust.txt</li>
<li>OpenAPI：/openapi.json</li>
<li>スキル一覧：/.well-known/skills/index.json</li>
<li>プライバシー：/privacy -- 利用規約：/terms -- 運営者情報：/impressum</li>
<li>プロフィール：__CLONE_PROFILE_URL__</li>
</ul>
<h2>運営者</h2>
<p>__CLONE_OPERATOR_LEGAL_NAME__<br>
__CLONE_LEGAL_ADDRESS__<br>
電話：__CLONE_BUSINESS_PHONE__<br>
メール：__CLONE_CONTACT_EMAIL__</p>
<p>※このページは機械翻訳です。</p>
</main>
</body>
</html>
`;
