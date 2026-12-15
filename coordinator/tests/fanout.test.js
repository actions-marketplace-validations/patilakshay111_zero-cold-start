"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { fanout } = require("../lib/github");

function repo(owner, name) {
  return { name, owner: { login: owner }, full_name: `${owner}/${name}` };
}

function depsFor({ installations, reposByInstall, optIn = {}, dispatchFail = {} }) {
  const dispatched = [];
  return {
    deps: {
      signAppJwt: () => "test-jwt",
      listInstallations: async () => installations,
      createInstallationToken: async ({ installationId }) => `token-${installationId}`,
      listInstallationRepos: async () => reposByInstall,
      checkOptIn: async ({ owner, repo: name }) => {
        const key = `${owner}/${name}`;
        if (key in optIn) return optIn[key];
        return { optedIn: true, reason: "opted-in" };
      },
      dispatchWorkflow: async ({ owner, repo: name }) => {
        const key = `${owner}/${name}`;
        if (dispatchFail[key]) throw new Error(dispatchFail[key]);
        dispatched.push(key);
        return { dispatched: true };
      },
    },
    dispatched,
  };
}

test("one repo failure does not prevent dispatching the others", async () => {
  const { deps, dispatched } = depsFor({
    installations: [{ id: 1 }],
    reposByInstall: [repo("acme", "good"), repo("acme", "bad"), repo("acme", "alsogood")],
    dispatchFail: { "acme/bad": "dispatch failed (422) for acme/bad" },
  });
  const summary = await fanout({ appId: "1", privateKeyPem: "k" }, deps);
  assert.deepEqual(dispatched.sort(), ["acme/alsogood", "acme/good"]);
  assert.equal(summary.dispatched, 2);
  assert.equal(summary.failed.length, 1);
  assert.equal(summary.failed[0].repo, "acme/bad");
});

test("repos without the marker are skipped, never dispatched", async () => {
  const { deps, dispatched } = depsFor({
    installations: [{ id: 1 }],
    reposByInstall: [repo("acme", "mon"), repo("acme", "random")],
    optIn: {
      "acme/mon": { optedIn: true, reason: "opted-in" },
      "acme/random": { optedIn: false, reason: "no-marker" },
    },
  });
  const summary = await fanout({ appId: "1", privateKeyPem: "k" }, deps);
  assert.deepEqual(dispatched, ["acme/mon"]);
  assert.equal(summary.skipped, 1);
  assert.equal(summary.failed.length, 0);
});

test("newly created template clone is enrolled on the next tick", async () => {
  // Tick 1: only the old repo exists.
  const first = depsFor({
    installations: [{ id: 7 }],
    reposByInstall: [repo("acme", "mon")],
  });
  const s1 = await fanout({ appId: "1", privateKeyPem: "k" }, first.deps);
  assert.deepEqual(first.dispatched, ["acme/mon"]);

  // Tick 2: user generated a second repo from the template (App has
  // all-repository access, so it appears in the installation list with the
  // marker already shipped by the template). No coordinator change needed.
  const second = depsFor({
    installations: [{ id: 7 }],
    reposByInstall: [repo("acme", "mon"), repo("acme", "mon-2")],
  });
  const s2 = await fanout({ appId: "1", privateKeyPem: "k" }, second.deps);
  assert.deepEqual(second.dispatched.sort(), ["acme/mon", "acme/mon-2"]);
  assert.equal(s2.checked, 2);
  void s1;
});

test("installation token failure is recorded per installation, others continue", async () => {
  const deps = {
    signAppJwt: () => "test-jwt",
    listInstallations: async () => [{ id: 1 }, { id: 2 }],
    createInstallationToken: async ({ installationId }) => {
      if (installationId === 1) throw new Error("suspended");
      return "token-2";
    },
    listInstallationRepos: async () => [repo("acme", "mon")],
    checkOptIn: async () => ({ optedIn: true, reason: "opted-in" }),
    dispatchWorkflow: async () => ({ dispatched: true }),
  };
  const summary = await fanout({ appId: "1", privateKeyPem: "k" }, deps);
  assert.equal(summary.dispatched, 1);
  assert.ok(summary.failed.some((f) => f.repo === "#installation-1"));
});

test("webhook signature verification accepts valid, rejects forged", async () => {
  const { verifyWebhookSignature } = require("../server");
  const crypto = require("crypto");
  const secret = "whsec-test";
  const payload = JSON.stringify({ action: "added" });
  const good = "sha256=" + crypto.createHmac("sha256", secret).update(payload, "utf8").digest("hex");
  assert.equal(verifyWebhookSignature({ payload, signature: good, secret }), true);
  assert.equal(verifyWebhookSignature({ payload, signature: "sha256=deadbeef", secret }), false);
  assert.equal(verifyWebhookSignature({ payload, signature: "", secret }), false);
});
