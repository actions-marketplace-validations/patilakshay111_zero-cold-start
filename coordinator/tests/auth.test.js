"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { authorizeCronRequest, createNonceStore } = require("../lib/auth");

function req(headers) {
  return { headers };
}

test("valid Bearer alone passes without timestamp/nonce (plain schedulers)", () => {
  const store = createNonceStore();
  const r = authorizeCronRequest(
    req({ authorization: "Bearer s3cret" }),
    { cronSecret: "s3cret", nowSec: 1_700_000_000, skewSec: 300, nonceStore: store }
  );
  assert.equal(r.ok, true);
  assert.equal(r.replayProtected, false);
});

test("timestamp without nonce is rejected (partial replay headers)", () => {
  const store = createNonceStore();
  const now = 1_700_000_000;
  const r = authorizeCronRequest(
    req({ authorization: "Bearer s3cret", "x-zcs-timestamp": String(now) }),
    { cronSecret: "s3cret", nowSec: now, skewSec: 300, nonceStore: store }
  );
  assert.equal(r.ok, false);
  assert.equal(r.status, 401);
});

test("valid request passes", () => {
  const store = createNonceStore();
  const now = 1_700_000_000;
  const r = authorizeCronRequest(
    req({ authorization: "Bearer s3cret", "x-zcs-timestamp": String(now), "x-zcs-nonce": "nonce-abc-123" }),
    { cronSecret: "s3cret", nowSec: now, skewSec: 300, nonceStore: store }
  );
  assert.equal(r.ok, true);
});

test("wrong secret is 401 and leaks nothing", () => {
  const store = createNonceStore();
  const now = 1_700_000_000;
  const r = authorizeCronRequest(
    req({ authorization: "Bearer wrong", "x-zcs-timestamp": String(now), "x-zcs-nonce": "nonce-abc-123" }),
    { cronSecret: "s3cret", nowSec: now, skewSec: 300, nonceStore: store }
  );
  assert.equal(r.ok, false);
  assert.equal(r.status, 401);
  assert.ok(!String(r.error).includes("s3cret"));
});

test("missing timestamp is rejected", () => {
  const store = createNonceStore();
  const r = authorizeCronRequest(
    req({ authorization: "Bearer s3cret", "x-zcs-nonce": "nonce-abc-123" }),
    { cronSecret: "s3cret", nowSec: 1_700_000_000, skewSec: 300, nonceStore: store }
  );
  assert.equal(r.ok, false);
  assert.equal(r.status, 401);
});

test("stale timestamp is rejected (replay window)", () => {
  const store = createNonceStore();
  const now = 1_700_000_000;
  const r = authorizeCronRequest(
    req({ authorization: "Bearer s3cret", "x-zcs-timestamp": String(now - 3600), "x-zcs-nonce": "nonce-abc-123" }),
    { cronSecret: "s3cret", nowSec: now, skewSec: 300, nonceStore: store }
  );
  assert.equal(r.ok, false);
  assert.match(r.error, /stale/i);
});

test("future timestamp beyond skew is rejected", () => {
  const store = createNonceStore();
  const now = 1_700_000_000;
  const r = authorizeCronRequest(
    req({ authorization: "Bearer s3cret", "x-zcs-timestamp": String(now + 3600), "x-zcs-nonce": "nonce-abc-123" }),
    { cronSecret: "s3cret", nowSec: now, skewSec: 300, nonceStore: store }
  );
  assert.equal(r.ok, false);
});

test("reused nonce is rejected as duplicate (replay)", () => {
  const store = createNonceStore();
  const now = 1_700_000_000;
  const opts = { cronSecret: "s3cret", nowSec: now, skewSec: 300, nonceStore: store };
  const first = authorizeCronRequest(
    req({ authorization: "Bearer s3cret", "x-zcs-timestamp": String(now), "x-zcs-nonce": "same-nonce-1" }),
    opts
  );
  assert.equal(first.ok, true);
  const replay = authorizeCronRequest(
    req({ authorization: "Bearer s3cret", "x-zcs-timestamp": String(now), "x-zcs-nonce": "same-nonce-1" }),
    opts
  );
  assert.equal(replay.ok, false);
  assert.equal(replay.status, 409);
});

test("missing server secret is 503, not 401", () => {
  const r = authorizeCronRequest(
    req({ authorization: "Bearer x", "x-zcs-timestamp": "1", "x-zcs-nonce": "nonce-abc-123" }),
    { cronSecret: "", nowSec: 1_700_000_000, nonceStore: createNonceStore() }
  );
  assert.equal(r.ok, false);
  assert.equal(r.status, 503);
});
