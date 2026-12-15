"use strict";

/**
 * ZeroColdStart central coordinator — thin HTTP server, stdlib only.
 *
 * Routes:
 *   GET  /healthz                  liveness (no auth)
 *   GET  /                         service info (no auth, no secrets)
 *   POST /api/zcs/fanout           external-cron tick -> fan out
 *                                   workflow_dispatch to opted-in repos
 *   POST /api/zcs/github-webhook   App webhook receiver (logging/enrollment
 *                                   visibility only; enrollment itself is
 *                                   polling-based, so nothing to configure
 *                                   here for correctness)
 *
 * Deploy anywhere Node 18+ runs: Render / Railway / Fly.io / a VPS
 * (`npm start`, set env, point cron-job.org at /api/zcs/fanout every 5 min).
 * See README.md for the full deployment + App setup guide.
 */

const http = require("http");
const crypto = require("crypto");
const { authorizeCronRequest, createNonceStore } = require("./lib/auth");
const { fanout } = require("./lib/github");

function env(name, fallback) {
  const v = process.env[name];
  return v == null || v === "" ? fallback : v;
}

const CONFIG = {
  port: Number(env("PORT", "3000")),
  cronSecret: env("CRON_SECRET", ""),
  appId: env("GITHUB_APP_ID", ""),
  privateKeyPem: (env("GITHUB_APP_PRIVATE_KEY", "") || "").replace(/\\n/g, "\n"),
  appSlug: env("GITHUB_APP_SLUG", "zero-cold-start-scheduler"),
  webhookSecret: env("WEBHOOK_SECRET", ""),
  markerPath: env("ZCS_MARKER_PATH", ".zero-cold-start.json"),
  workflow: env("ZCS_DISPATCH_WORKFLOW", "coordinator-ping.yml"),
  ref: env("ZCS_REF", "main"),
  concurrency: Math.max(1, Number(env("ZCS_CONCURRENCY", "5")) || 5),
  skewSec: Number(env("ZCS_SKEW_SEC", "300")) || 300,
};

const nonceStore = createNonceStore({ ttlSec: 600 });
let fanoutRunning = false;

function redactHeaders(headers) {
  const out = Object.assign({}, headers);
  if (out.authorization) out.authorization = "[redacted]";
  return out;
}

function log(level, msg, extra) {
  const line = { level, msg, time: new Date().toISOString() };
  if (extra) line.extra = extra;
  // Never log secrets: only redacted headers and error messages go here.
  process.stdout.write(JSON.stringify(line) + "\n");
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(body);
}

function readBody(req, limitBytes = 256 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > limitBytes) {
        reject(new Error("body too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function verifyWebhookSignature({ payload, signature, secret }) {
  if (!signature || !signature.startsWith("sha256=")) return false;
  const hmac = crypto.createHmac("sha256", secret);
  hmac.update(payload, "utf8");
  const expected = `sha256=${hmac.digest("hex")}`;
  const a = Buffer.from(signature, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

async function handleFanout(req, res) {
  const nowSec = Math.floor(Date.now() / 1000);
  const auth = authorizeCronRequest(
    { headers: req.headers },
    { cronSecret: CONFIG.cronSecret, nowSec, skewSec: CONFIG.skewSec, nonceStore }
  );
  if (!auth.ok) {
    log("warn", "fanout rejected", { status: auth.status, error: auth.error });
    return sendJson(res, auth.status, { ok: false, error: auth.error });
  }
  if (!CONFIG.appId || !CONFIG.privateKeyPem) {
    log("error", "fanout misconfigured: GITHUB_APP_ID / GITHUB_APP_PRIVATE_KEY missing");
    return sendJson(res, 503, { ok: false, error: "coordinator misconfigured (GitHub App)" });
  }
  if (fanoutRunning) {
    // Overlapping tick: the previous 5-minute run is still fanning out.
    // Tell the scheduler to back off instead of double-dispatching.
    return sendJson(res, 429, { ok: false, error: "fanout already running" });
  }
  fanoutRunning = true;
  try {
    const summary = await fanout(
      {
        appId: CONFIG.appId,
        privateKeyPem: CONFIG.privateKeyPem,
        markerPath: CONFIG.markerPath,
        workflow: CONFIG.workflow,
        ref: CONFIG.ref,
        concurrency: CONFIG.concurrency,
        nowSec,
      },
      null
    );
    log("info", "fanout complete", {
      installations: summary.installations,
      checked: summary.checked,
      optedIn: summary.optedIn,
      dispatched: summary.dispatched,
      skipped: summary.skipped,
      failed: summary.failed.length,
    });
    return sendJson(res, 200, Object.assign({ ok: true }, summary));
  } catch (error) {
    log("error", "fanout failed", { error: String((error && error.message) || error) });
    return sendJson(res, 502, { ok: false, error: "fanout failed" });
  } finally {
    fanoutRunning = false;
  }
}

async function handleWebhook(req, res) {
  let payload = "";
  try {
    payload = await readBody(req);
  } catch {
    return sendJson(res, 413, { ok: false, error: "body too large" });
  }
  const event = req.headers["x-github-event"] || "unknown";
  if (CONFIG.webhookSecret) {
    const sig = req.headers["x-hub-signature-256"] || "";
    if (!verifyWebhookSignature({ payload, signature: sig, secret: CONFIG.webhookSecret })) {
      log("warn", "webhook rejected: bad signature", { event });
      return sendJson(res, 401, { ok: false, error: "bad signature" });
    }
  }
  let action = "";
  try {
    action = JSON.parse(payload).action || "";
  } catch {
    action = "unparseable";
  }
  // Enrollment is polling-based (each fanout lists installation repos fresh),
  // so the webhook only exists for visibility. Never dispatch from here.
  log("info", "webhook received", { event, action });
  return sendJson(res, 200, { ok: true });
}

async function router(req, res) {
  const url = new URL(req.url, "http://localhost");
  if (req.method === "GET" && url.pathname === "/healthz") {
    return sendJson(res, 200, { ok: true, service: "zero-cold-start-coordinator", time: new Date().toISOString() });
  }
  if (req.method === "GET" && url.pathname === "/") {
    return sendJson(res, 200, {
      service: "zero-cold-start-coordinator",
      usage: "POST /api/zcs/fanout with Bearer CRON_SECRET + X-ZCS-Timestamp + X-ZCS-Nonce",
      install: `https://github.com/apps/${CONFIG.appSlug}/installations/new`,
    });
  }
  if (req.method === "POST" && url.pathname === "/api/zcs/fanout") return handleFanout(req, res);
  if (req.method === "POST" && url.pathname === "/api/zcs/github-webhook") return handleWebhook(req, res);
  return sendJson(res, 404, { ok: false, error: "not found" });
}

const server = http.createServer((req, res) => {
  router(req, res).catch((error) => {
    log("error", "request failed", { error: String((error && error.message) || error) });
    if (!res.headersSent) sendJson(res, 500, { ok: false, error: "internal error" });
  });
});

if (require.main === module) {
  server.listen(CONFIG.port, () => {
    log("info", `coordinator listening on :${CONFIG.port}`, {
      headers: redactHeaders({}),
      workflow: CONFIG.workflow,
      marker: CONFIG.markerPath,
    });
  });
}

module.exports = { server, CONFIG, verifyWebhookSignature, handleFanout };
