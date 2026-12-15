"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const {
  signAppJwt,
  parseNextLink,
  listAll,
  checkOptIn,
  dispatchWorkflow,
} = require("../lib/github");

// --- JWT: sign with a throwaway RSA key, verify the signature ourselves ---

function makeKeyPair() {
  return crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
}

test("signAppJwt produces a verifiable RS256 JWT", () => {
  const { publicKey, privateKey } = makeKeyPair();
  const now = 1_700_000_000;
  const jwt = signAppJwt({ appId: "123", privateKeyPem: privateKey, nowSec: now });
  const [h, p, s] = jwt.split(".");
  assert.ok(h && p && s);
  assert.equal(JSON.parse(Buffer.from(h, "base64").toString()).alg, "RS256");
  const payload = JSON.parse(Buffer.from(p, "base64").toString());
  assert.equal(payload.iss, "123");
  assert.ok(payload.exp - payload.iat <= 660);
  const verifier = crypto.createVerify("RSA-SHA256");
  verifier.update(`${h}.${p}`);
  assert.equal(verifier.verify(publicKey, Buffer.from(s, "base64url")), true);
});

// --- Pagination ---

function stubFetch(pages) {
  let i = 0;
  return async () => {
    const page = pages[i++];
    return {
      ok: true,
      status: 200,
      headers: { get: (n) => (n === "link" ? page.link : null) },
      json: async () => page.body,
    };
  };
}

test("listAll follows Link rel=next across pages", async () => {
  const fetchImpl = stubFetch([
    { body: { repositories: [{ name: "a" }] }, link: '<https://api.github.com/p2>; rel="next", <https://x>; rel="last"' },
    { body: { repositories: [{ name: "b" }] }, link: null },
  ]);
  const out = await listAll({ url: "https://api.github.com/p1", token: "t", key: "repositories", fetchImpl });
  assert.deepEqual(out.map((r) => r.name), ["a", "b"]);
});

test("parseNextLink ignores non-next rels", () => {
  assert.equal(parseNextLink(null), null);
  assert.equal(parseNextLink('<https://x>; rel="last"'), null);
  assert.equal(parseNextLink('<https://n>; rel="next"'), "https://n");
});

// --- Opt-in marker ---

function contentsFetch({ status, jsonBody }) {
  return async () => ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    json: async () => jsonBody,
    text: async () => "",
  });
}

function markerFile(obj) {
  return { type: "file", content: Buffer.from(JSON.stringify(obj)).toString("base64") };
}

test("repo with coordinator:true is opted in", async () => {
  const r = await checkOptIn({
    owner: "o",
    repo: "r",
    ref: "main",
    token: "t",
    markerPath: ".zero-cold-start.json",
    fetchImpl: contentsFetch({ status: 200, jsonBody: markerFile({ version: 1, coordinator: true }) }),
  });
  assert.equal(r.optedIn, true);
});

test("repo without marker file is ignored (404)", async () => {
  const r = await checkOptIn({
    owner: "o",
    repo: "r",
    ref: "main",
    token: "t",
    markerPath: ".zero-cold-start.json",
    fetchImpl: contentsFetch({ status: 404, jsonBody: {} }),
  });
  assert.deepEqual(r, { optedIn: false, reason: "no-marker" });
});

test("repo with coordinator:false or missing flag is ignored", async () => {
  for (const obj of [{ version: 1, coordinator: false }, { version: 1 }, {}]) {
    const r = await checkOptIn({
      owner: "o",
      repo: "r",
      ref: "main",
      token: "t",
      markerPath: ".zero-cold-start.json",
      fetchImpl: contentsFetch({ status: 200, jsonBody: markerFile(obj) }),
    });
    assert.equal(r.optedIn, false, JSON.stringify(obj));
  }
});

test("repo with malformed marker JSON is ignored, not fatal", async () => {
  const r = await checkOptIn({
    owner: "o",
    repo: "r",
    ref: "main",
    token: "t",
    markerPath: ".zero-cold-start.json",
    fetchImpl: contentsFetch({
      status: 200,
      jsonBody: { type: "file", content: Buffer.from("{{{not json").toString("base64") },
    }),
  });
  assert.deepEqual(r, { optedIn: false, reason: "marker-malformed" });
});

// --- Dispatch ---

test("dispatchWorkflow accepts 204", async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts });
    return { status: 204, ok: true, text: async () => "" };
  };
  const r = await dispatchWorkflow({ owner: "o", repo: "r", workflow: "coordinator-ping.yml", token: "t", ref: "main", inputs: { force: "false" }, fetchImpl });
  assert.equal(r.dispatched, true);
  assert.match(calls[0].url, /coordinator-ping\.yml\/dispatches/);
  assert.equal(JSON.parse(calls[0].opts.body).ref, "main");
});

test("dispatchWorkflow throws (does not swallow) API errors", async () => {
  const fetchImpl = async () => ({ status: 422, ok: false, text: async () => "workflow disabled" });
  await assert.rejects(
    () => dispatchWorkflow({ owner: "o", repo: "r", workflow: "coordinator-ping.yml", token: "t", ref: "main", fetchImpl }),
    /422/
  );
});
