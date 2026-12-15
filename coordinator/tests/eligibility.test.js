"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { parseCadence, parseLastPing, isDue } = require("../lib/eligibility");

test("allowed cadences pass through", () => {
  for (const c of [5, 10, 15, 30, 60]) {
    const r = parseCadence(String(c));
    assert.equal(r.cadence, c);
    assert.equal(r.fallback, false);
  }
});

test("missing/malformed/out-of-range cadence falls back to 5", () => {
  for (const raw of ["", null, undefined, "abc", "7", "1", "0", "-5", "5.5", "every 5"]) {
    const r = parseCadence(raw);
    assert.equal(r.cadence, 5, `raw=${JSON.stringify(raw)}`);
    assert.equal(r.fallback, true);
  }
});

test("fresh repo with no .last-ping is due (initial state)", () => {
  const r = isDue({ lastPingRaw: null, cadence: 5, nowSec: 1_700_000_000 });
  assert.equal(r.due, true);
  assert.equal(r.reason, "initial");
});

test("malformed .last-ping fails open (due)", () => {
  const r = isDue({ lastPingRaw: "not-a-timestamp", cadence: 10, nowSec: 1_700_000_000 });
  assert.equal(r.due, true);
  assert.equal(r.reason, "malformed-last-ping");
});

test("10-minute repo pings every second eligible 5-minute tick", () => {
  const base = 1_700_000_000;
  // Just pinged: not due.
  assert.equal(isDue({ lastPingRaw: String(base), cadence: 10, nowSec: base + 5 * 60 }).due, false);
  // One more tick later: due.
  assert.equal(isDue({ lastPingRaw: String(base), cadence: 10, nowSec: base + 10 * 60 }).due, true);
});

test("exact boundary counts as due", () => {
  assert.equal(isDue({ lastPingRaw: "1000", cadence: 5, nowSec: 1000 + 5 * 60 }).due, true);
});

test("future .last-ping (clock skew) is not due, never crashes", () => {
  const r = isDue({ lastPingRaw: String(1_700_000_000 + 600), cadence: 5, nowSec: 1_700_000_000 });
  assert.equal(r.due, false);
  assert.equal(r.reason, "clock-skew");
});

test("parseLastPing trims whitespace", () => {
  assert.equal(parseLastPing("  12345\n").last, 12345);
});
