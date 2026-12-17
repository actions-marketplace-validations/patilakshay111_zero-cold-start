# ZeroColdStart coordinator

One external cron fans out to every opted-in template repo. No per-repo
schedules, no user tokens, no duplicate pings.

```
cron-job.org (every 5 min)
  --POST /api/zcs/fanout (Bearer CRON_SECRET + timestamp + nonce)-->
coordinator (this service)
  --GitHub App installation token, workflow_dispatch per repo-->
template repos (coordinator-ping.yml -> zero-cold-start@v1 -> report commit)
```

## Why this exists

GitHub's `schedule` trigger runs on shared best-effort infrastructure: delays
of 5–20 minutes at crowded cron boundaries, silently dropped runs, and
auto-disabling after 60 days of repo inactivity. The fix is the standard one:
move timing to a reliable external scheduler and let GitHub do what it is good
at — running the job. The coordinator is the middle layer that turns one
authenticated tick into one `workflow_dispatch` per opted-in repo, using a
GitHub App installation token instead of any user's PAT.

## One-time operator setup (only you do this)

### 1. Create the GitHub App (5 min, GitHub UI — cannot be automated)

1. GitHub → Settings → Developer settings → GitHub Apps → New GitHub App.
2. Name it anything; set the homepage to
   `https://github.com/patilakshay111/zero-cold-start`.
3. **Permissions (exact, least-privilege):**
   | Permission | Access | Why |
   | --- | --- | --- |
   | Actions | Read and write | Dispatch `coordinator-ping.yml` via `workflow_dispatch`. `repository_dispatch` is deliberately NOT used — it would need broader Contents: write. |
   | Contents | Read-only | Read the `.zero-cold-start.json` opt-in marker. The coordinator never writes to repos; each repo's own workflow commits with its `GITHUB_TOKEN`. |
   | Metadata | Read-only | Mandatory for every GitHub App. |
4. Webhook: *optional*. If you want install/uninstall visibility, set the URL
   to `https://<coordinator>/api/zcs/github-webhook`, subscribe to
   `installation` + `installation_repositories`, and store the secret in
   `WEBHOOK_SECRET`. Enrollment does NOT depend on the webhook: every tick
   lists installation repos fresh.
5. Create a private key → downloads a `.pem`. Note the App ID.
6. Note the App slug (URL segment under `https://github.com/apps/<slug>`);
   put it in `GITHUB_APP_SLUG` so the template Install button points at it.

### 2. Deploy the coordinator

Anywhere Node 18+ runs. `render.yaml` (Render free tier) is included:

```sh
cd coordinator
npm install --omit=dev
PORT=3000 \
CRON_SECRET='<long random>' \
GITHUB_APP_ID='<app id>' \
GITHUB_APP_PRIVATE_KEY="$(cat app.pem)" \
GITHUB_APP_SLUG='zero-cold-start-scheduler' \
WEBHOOK_SECRET='<same as App webhook secret, or empty>' \
npm start
```

Health check: `GET /healthz` → `{"ok":true,...}`.

### 3. One external cron (cron-job.org, free)

- URL: `POST https://<coordinator>/api/zcs/fanout`
- Header: `Authorization: Bearer <CRON_SECRET>` (static value — that's all
  cron-job.org needs).
- Optional hardening if your scheduler supports templated headers:
  `X-ZCS-Timestamp` (unix seconds) + `X-ZCS-Nonce` (unique per call).
  When present they are enforced (stale/replayed calls rejected with
  401/409); when absent, the Bearer alone is accepted.
- Schedule: every 5 minutes (`*/5 * * * *`). Timeout 30 s is fine for a
  handful of repos; raise toward 120 s once you serve dozens.
- Expect `200` with `{ok:true, checked, optedIn, dispatched, skipped, failed}`.
  `401` = wrong secret / stale timestamp / reused nonce.
  `409` = nonce already seen (replay or double-fire).
  `429` = previous tick still running (back off).

cron-job.org supports custom headers; use its dynamic timestamp/nonce
variables so every call is unique. The timestamp must be within 300 s of the
server clock (`ZCS_SKEW_SEC`) and each nonce is accepted exactly once.

## What each user still does (and nothing more)

1. Click **Install ZeroColdStart** in the template README.
2. Approve the GitHub App installation (GitHub's own confirmation screen —
   this consent cannot be skipped or automated).
3. Pick **Only select repositories** → select your monitor repo(s). Choose
   **All repositories** only if you want future clones auto-enrolled; otherwise
   you must add each new clone under the App's installation settings (GitHub
   limitation). App access is read-only: repo contents (only
   `.zero-cold-start.json`), workflow dispatch, metadata — it never writes
   your files.
4. Use the template → paste URLs → done. No tokens, no YAML, no cron-job.org.

## Security properties

- App credentials live only in the coordinator host's env. Never in template
  files, workflow logs, or client repos.
- The fanout endpoint accepts no repo list and no URLs — it only enumerates
  repos the installation token can already see. There is no public endpoint
  that pings arbitrary URLs (no SSRF surface).
- Secrets are never logged (Authorization header is redacted; error messages
  carry status codes, not tokens).
- Overlapping ticks return `429` instead of double-dispatching; replayed
  requests return `401`/`409`.

## Cadence semantics

`.last-ping` inside each repo is the source of truth. The coordinator ticks
every 5 minutes; the `coordinator-ping.yml` workflow compares
`now - .last-ping` against `CADENCE_MINUTES` (5/10/15/30/60, default 5) and
skips when not due. A 10-minute repo is pinged every second eligible tick.
Missing `.last-ping` (fresh repo) pings immediately; malformed values fail
open (an extra ping beats a missed one); future timestamps (clock skew) wait
it out. All comparisons use UTC epoch seconds — no time-zone handling needed.

## API rate limits & scale

- Per tick per repo: 1 Contents read (marker, cacheable) + 1 Actions dispatch.
  With `ZCS_CONCURRENCY=5` and pagination capped at 20 pages, a few hundred
  repos fit comfortably inside the installation-token rate limit.
- Failures are per-repo isolated: one repo's 4xx/5xx lands in
  `summary.failed` and the rest still dispatch (`Promise.allSettled`
  semantics + worker pool).

## Local development & tests

```sh
cd coordinator
npm test        # 29 tests, stdlib only (node:test + node:assert)
```

`node --check` on all sources. No build step, no dependencies to audit.

## License

PolyForm Noncommercial 1.0.0 — same as the action. See `../LICENSE`.
