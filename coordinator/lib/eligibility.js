"use strict";

/**
 * Per-repository cadence eligibility. Pure functions, no I/O, UTC epoch
 * seconds everywhere (no time zones to get wrong).
 *
 * .last-ping inside each repo is the source of truth. The coordinator ticks
 * every 5 minutes; a repo with CADENCE_MINUTES=10 is pinged on every second
 * eligible tick. Central durable state is deliberately avoided: it would
 * duplicate .last-ping and diverge from it (missed dispatches, rebased
 * histories). A wrong or missing central guess can only cause a useless
 * dispatch; the workflow's own due-gate (same math) is the final arbiter.
 *
 * Rules:
 * - Allowed cadences: 5 | 10 | 15 | 30 | 60. Anything else (missing,
 *   malformed, out of list) falls back to 5 with a warning flag.
 * - No .last-ping (fresh repo) -> due immediately.
 * - Malformed .last-ping -> due immediately (fail-open: a missed ping is
 *   worse than an extra one; the workflow commits a fresh timestamp).
 * - Negative age (clock skew, future timestamp) -> NOT due (safe: wait it out).
 */

const ALLOWED = [5, 10, 15, 30, 60];
const DEFAULT_CADENCE = 5;

function parseCadence(raw) {
  const digits = String(raw == null ? "" : raw).trim().match(/^\d+$/);
  if (!digits) return { cadence: DEFAULT_CADENCE, fallback: true };
  const n = Number(digits[0]);
  if (!ALLOWED.includes(n)) return { cadence: DEFAULT_CADENCE, fallback: true };
  return { cadence: n, fallback: false };
}

function parseLastPing(raw) {
  if (raw == null || raw === "") return { last: null, malformed: false };
  const s = String(raw).trim();
  if (!/^\d+$/.test(s)) return { last: null, malformed: true };
  return { last: Number(s), malformed: false };
}

function isDue({ lastPingRaw, cadence, nowSec }) {
  const { last, malformed } = parseLastPing(lastPingRaw);
  if (last == null) return { due: true, reason: malformed ? "malformed-last-ping" : "initial" };
  const ageMin = Math.floor((nowSec - last) / 60);
  if (ageMin < 0) return { due: false, reason: "clock-skew", ageMin };
  if (ageMin >= cadence) return { due: true, reason: "due", ageMin };
  return { due: false, reason: "not-due", ageMin };
}

module.exports = { ALLOWED, DEFAULT_CADENCE, parseCadence, parseLastPing, isDue };
