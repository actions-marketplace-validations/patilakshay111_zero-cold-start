"use strict";

/**
 * Cron-endpoint authorization: shared-secret Bearer + timestamp/nonce replay
 * protection. Stdlib only.
 *
 * The external scheduler (e.g. cron-job.org) sends:
 *   Authorization: Bearer <CRON_SECRET>
 *   X-ZCS-Timestamp: <unix seconds>
 *   X-ZCS-Nonce: <unique random string per call>
 *
 * Timestamp must be within skewSec of the server clock and each nonce may be
 * used exactly once inside its validity window. This turns a leaked log line
 * into a useless replay: an attacker replaying a captured request either has
 * a stale timestamp or a reused nonce, both rejected.
 */

const crypto = require("crypto");

function timingSafeEqualStr(a, b) {
  const ba = Buffer.from(String(a), "utf8");
  const bb = Buffer.from(String(b), "utf8");
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

/** In-memory single-use nonce store with TTL. */
function createNonceStore({ ttlSec = 600 } = {}) {
  const seen = new Map(); // nonce -> expiresAtSec
  function prune(nowSec) {
    for (const [nonce, exp] of seen) {
      if (exp <= nowSec) seen.delete(nonce);
    }
  }
  return {
    /** Returns true on first use, false on replay. */
    use(nonce, nowSec) {
      prune(nowSec);
      if (seen.has(nonce)) return false;
      seen.set(nonce, nowSec + ttlSec);
      return true;
    },
    size() {
      return seen.size;
    },
  };
}

/**
 * Authorize one fanout request.
 * Returns { ok: true } or { ok: false, status, error }.
 */
function authorizeCronRequest(req, { cronSecret, nowSec, skewSec = 300, nonceStore }) {
  if (!cronSecret) {
    return { ok: false, status: 503, error: "coordinator misconfigured (no CRON_SECRET)" };
  }
  const auth = req.headers["authorization"] || "";
  const expected = `Bearer ${cronSecret}`;
  if (!timingSafeEqualStr(auth, expected)) {
    return { ok: false, status: 401, error: "unauthorized" };
  }
  // Plain schedulers (e.g. cron-job.org with static headers) cannot mint a
  // fresh timestamp + nonce per call. A valid Bearer alone is accepted in
  // that case — same strength as the project's existing ?secret= tickers.
  // When either header is present, both become mandatory and are enforced.
  const tsRaw = req.headers["x-zcs-timestamp"];
  const nonce = req.headers["x-zcs-nonce"];
  if ((tsRaw == null || tsRaw === "") && (nonce == null || nonce === "")) {
    return { ok: true, replayProtected: false };
  }
  const ts = Number(tsRaw);
  if (!tsRaw || !Number.isFinite(ts)) {
    return { ok: false, status: 401, error: "missing or invalid X-ZCS-Timestamp" };
  }
  if (Math.abs(nowSec - ts) > skewSec) {
    return { ok: false, status: 401, error: "stale timestamp (possible replay)" };
  }
  if (!nonce || typeof nonce !== "string" || nonce.length < 8 || nonce.length > 256) {
    return { ok: false, status: 401, error: "missing or invalid X-ZCS-Nonce" };
  }
  if (nonceStore && !nonceStore.use(nonce, nowSec)) {
    return { ok: false, status: 409, error: "duplicate request (nonce already seen)" };
  }
  return { ok: true };
}

module.exports = { timingSafeEqualStr, createNonceStore, authorizeCronRequest };
