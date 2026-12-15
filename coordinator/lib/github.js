"use strict";

/**
 * GitHub App plumbing, stdlib only (global fetch + node:crypto).
 *
 * Least-privilege design:
 * - The coordinator authenticates as a GitHub App (JWT) and mints a short
 *   installation token per installation. It only ever touches repositories
 *   the App installation can already see — ownership/installation is
 *   validated by GitHub itself, never by caller input.
 * - Dispatch uses workflow_dispatch, which needs Actions: read+write on the
 *   App. repository_dispatch would need broader Contents: write, so it is
 *   deliberately NOT used.
 * - Opt-in is verified by reading the marker file, which needs
 *   Contents: read-only. The coordinator never writes to repos.
 *
 * Required GitHub App permissions (exact):
 *   Actions:        Read and write  (dispatch the coordinator-ping workflow)
 *   Contents:       Read-only       (read the opt-in marker file)
 *   Metadata:       Read-only       (mandatory for every GitHub App)
 * Optional webhook subscriptions (logging/enrollment visibility only):
 *   installation, installation_repositories
 */

const crypto = require("crypto");

const API = "https://api.github.com";
const USER_AGENT = "zero-cold-start-coordinator/1 (+https://github.com/patilakshay111/zero-cold-start)";

function base64url(input) {
  return Buffer.from(input).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Mint a GitHub App JWT (RS256, 10-minute lifetime). Throws on bad key. */
function signAppJwt({ appId, privateKeyPem, nowSec }) {
  const now = nowSec != null ? nowSec : Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64url(
    JSON.stringify({ iat: now - 60, exp: now + 600, iss: String(appId) })
  );
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(`${header}.${payload}`);
  const signature = base64url(signer.sign(privateKeyPem));
  return `${header}.${payload}.${signature}`;
}

function ghHeaders(token, extra) {
  return Object.assign(
    {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "User-Agent": USER_AGENT,
      "X-GitHub-Api-Version": "2022-11-28",
    },
    extra || {}
  );
}

function parseNextLink(linkHeader) {
  if (!linkHeader) return null;
  const parts = String(linkHeader).split(",");
  for (const part of parts) {
    const m = part.match(/<([^>]+)>\s*;\s*rel="([^"]+)"/);
    if (m && m[2] === "next") return m[1];
  }
  return null;
}

/** GET following pagination. Returns { items, key } merged across pages. */
async function listAll({ url, token, key, fetchImpl }) {
  const fetchFn = fetchImpl || fetch;
  const out = [];
  let next = url;
  let pages = 0;
  while (next) {
    pages += 1;
    if (pages > 20) throw new Error("pagination depth exceeded (possible loop)");
    const res = await fetchFn(next, { headers: ghHeaders(token) });
    if (!res.ok) {
      throw new Error(`GitHub API ${res.status} on ${new URL(next).pathname}`);
    }
    const data = await res.json();
    const items = key ? data[key] : data;
    if (Array.isArray(items)) out.push(...items);
    next = parseNextLink(res.headers.get("link"));
  }
  return out;
}

async function listInstallations({ appJwt, fetchImpl }) {
  return listAll({ url: `${API}/app/installations`, token: appJwt, fetchImpl });
}

async function listInstallationRepos({ installationToken, fetchImpl, perPage = 100 }) {
  return listAll({
    url: `${API}/installation/repositories?per_page=${perPage}`,
    token: installationToken,
    key: "repositories",
    fetchImpl,
  });
}

async function createInstallationToken({ appJwt, installationId, fetchImpl }) {
  const fetchFn = fetchImpl || fetch;
  const res = await fetchFn(`${API}/app/installations/${installationId}/access_tokens`, {
    method: "POST",
    headers: ghHeaders(appJwt),
  });
  if (!res.ok) throw new Error(`installation token request failed (${res.status})`);
  const data = await res.json();
  if (!data.token) throw new Error("installation token response had no token");
  return data.token;
}

/**
 * Opt-in check: the repo must ship the marker file with
 * { "coordinator": true }. Anything else (missing file, bad JSON,
 * coordinator:false, wrong version) means "ignore this repo".
 */
async function checkOptIn({ owner, repo, ref, token, markerPath, fetchImpl }) {
  const fetchFn = fetchImpl || fetch;
  const url = `${API}/repos/${owner}/${repo}/contents/${markerPath}?ref=${encodeURIComponent(ref)}`;
  const res = await fetchFn(url, { headers: ghHeaders(token) });
  if (res.status === 404) return { optedIn: false, reason: "no-marker" };
  if (res.status === 403) return { optedIn: false, reason: "forbidden" };
  if (!res.ok) throw new Error(`marker lookup failed (${res.status}) for ${owner}/${repo}`);
  const data = await res.json();
  if (data.type !== "file" || typeof data.content !== "string") {
    return { optedIn: false, reason: "marker-not-file" };
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(data.content, "base64").toString("utf8"));
  } catch {
    return { optedIn: false, reason: "marker-malformed" };
  }
  if (parsed && parsed.coordinator === true) return { optedIn: true, reason: "opted-in" };
  return { optedIn: false, reason: "not-opted" };
}

async function dispatchWorkflow({ owner, repo, workflow, token, ref, inputs, fetchImpl }) {
  const fetchFn = fetchImpl || fetch;
  const url = `${API}/repos/${owner}/${repo}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`;
  const res = await fetchFn(url, {
    method: "POST",
    headers: ghHeaders(token, { "Content-Type": "application/json" }),
    body: JSON.stringify({ ref, inputs: inputs || {} }),
  });
  if (res.status === 204 || res.status === 201) return { dispatched: true };
  const body = await res.text().catch(() => "");
  throw new Error(`dispatch failed (${res.status}) for ${owner}/${repo}: ${body.slice(0, 200)}`);
}

/** Concurrency-limited map that never rejects (per-item try/catch). */
async function mapSettled(items, limit, fn) {
  const results = new Array(items.length);
  let i = 0;
  const workers = new Array(Math.max(1, Math.min(limit, items.length))).fill(0).map(async () => {
    while (true) {
      const idx = i;
      i += 1;
      if (idx >= items.length) return;
      try {
        results[idx] = { status: "fulfilled", value: await fn(items[idx], idx) };
      } catch (error) {
        results[idx] = { status: "rejected", reason: error };
      }
    }
  });
  await Promise.all(workers);
  return results;
}

/**
 * One fanout tick. `deps` is injectable for tests; defaults hit GitHub.
 * Never throws for per-repo failures — they land in summary.failed.
 */
async function fanout(config, deps) {
  const {
    appId,
    privateKeyPem,
    markerPath = ".zero-cold-start.json",
    workflow = "coordinator-ping.yml",
    ref = "main",
    concurrency = 5,
    nowSec,
  } = config;
  const d = deps || {};
  const fetchImpl = d.fetchImpl;
  const signJwt = d.signAppJwt || signAppJwt;
  const appJwt = signJwt({ appId, privateKeyPem, nowSec });

  const installations = d.listInstallations
    ? await d.listInstallations({ appJwt })
    : await listInstallations({ appJwt, fetchImpl });

  const summary = {
    installations: installations.length,
    checked: 0,
    optedIn: 0,
    dispatched: 0,
    skipped: 0,
    failed: [],
    at: new Date((nowSec != null ? nowSec : Math.floor(Date.now() / 1000)) * 1000).toISOString(),
  };

  for (const inst of installations) {
    const installationId = inst.id;
    let token;
    try {
      token = d.createInstallationToken
        ? await d.createInstallationToken({ appJwt, installationId })
        : await createInstallationToken({ appJwt, installationId, fetchImpl });
    } catch (error) {
      summary.failed.push({ repo: `#installation-${installationId}`, error: String(error && error.message || error) });
      continue;
    }
    const repos = d.listInstallationRepos
      ? await d.listInstallationRepos({ installationToken: token }).catch((error) => {
          summary.failed.push({ repo: `#installation-${installationId}`, error: String(error && error.message || error) });
          return [];
        })
      : await listInstallationRepos({ installationToken: token, fetchImpl }).catch((error) => {
          summary.failed.push({ repo: `#installation-${installationId}`, error: String(error && error.message || error) });
          return [];
        });

    const checkOne = async (repo) => {
      const owner = repo.owner && repo.owner.login;
      const name = repo.name;
      const slug = `${owner}/${name}`;
      summary.checked += 1;
      try {
        const opt = d.checkOptIn
          ? await d.checkOptIn({ owner, repo: name, ref, token, markerPath })
          : await checkOptIn({ owner, repo: name, ref, token, markerPath, fetchImpl });
        if (!opt.optedIn) {
          summary.skipped += 1;
          return { slug, action: "skipped", reason: opt.reason };
        }
        summary.optedIn += 1;
        const disp = d.dispatchWorkflow
          ? await d.dispatchWorkflow({ owner, repo: name, workflow, token, ref, inputs: { force: "false" } })
          : await dispatchWorkflow({ owner, repo: name, workflow, token, ref, inputs: { force: "false" } });
        if (disp && disp.dispatched) summary.dispatched += 1;
        return { slug, action: "dispatched" };
      } catch (error) {
        summary.failed.push({ repo: slug, error: String((error && error.message) || error) });
        return { slug, action: "failed" };
      }
    };

    await mapSettled(repos, concurrency, checkOne);
  }
  return summary;
}

module.exports = {
  API,
  signAppJwt,
  parseNextLink,
  listAll,
  listInstallations,
  listInstallationRepos,
  createInstallationToken,
  checkOptIn,
  dispatchWorkflow,
  fanout,
};
