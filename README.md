<p align="center">
  <img src="./logo.svg" width="88" alt="ZeroColdStart logo" />
</p>

<h1 align="center">ZeroColdStart — keep deployed services awake</h1>

<p align="center">
  <a href="https://github.com/new?template_owner=patilakshay111&template_name=zero-cold-start-template&name=my-uptime-monitor&description=My+uptime+monitor&visibility=public">
    <img src="https://img.shields.io/badge/START-Create_your_monitoring_repo-16A34A?style=for-the-badge&logo=github&logoColor=white" width="400" alt="Start — create your monitoring repo" />
  </a><br />
  <b>New here? Hit START</b> — name is prefilled (<code>my-uptime-monitor</code>, change it if you like), repo defaults to <b>public</b> so Actions minutes stay free (unlimited on public repos; private is capped at 2,000/month). Then paste URLs when asked, done. No YAML, ever.
</p>

<p align="center">
  <a href="https://github.com/patilakshay111/zero-cold-start/actions/workflows/ci.yml">CI passing</a>
  &nbsp;·&nbsp;
  <a href="./LICENSE">Non-commercial license — free for personal, hobby &amp; research use</a>
</p>

<h3 align="center">Keep your free-tier services warm. Ping <i>unlimited</i> URLs on a schedule —<br />Render, Railway, Fly.io, Koyeb, anything with an <code>https://</code> address.</h3>

<p align="center">If your Render free app sleeps after inactivity and visitors face a 30–60&nbsp;second cold start, ZeroColdStart keeps it awake — a free UptimeRobot alternative purpose-built for cold starts.</p>

> ### Get started in 3 steps — done in 2 minutes
> | | |
> |---|---|
> | **1. Click START** | Hit the green button above. Keep all defaults and create your monitoring repo (public — unlimited Actions minutes). |
> | **2. Add URLs** | In your new repo, open `urls.txt` and add the links you never want to sleep on the free tier. Commit. |
> | **3. Install ZeroColdStart** *(first time only)* | Click **Install** in your new repo's README, approve GitHub's confirmation, choose **Only select repositories** → your monitor repo. (Pick **All repositories** only if you want future clones auto-enrolled.) App access is read-only: repo contents (only `.zero-cold-start.json`), workflow dispatch, metadata — it never writes your files. |
>
> **All done.** The URLs in your `urls.txt` are now pinged every 5 minutes so your free apps never sleep — and the full monitoring report (status, latency, uptime, history) lives right in your repo's README.
>
> **Public by default, on purpose:** GitHub gives public repos unlimited free Actions minutes; private repos are capped at 2,000/month. The coordinator starts a workflow run on every 5-minute tick (288 runs/day), and private jobs are billed at a 1-minute minimum — that's ~8,640 minutes/month no matter what `CADENCE_MINUTES` is set to, hitting the 2,000-minute cap in about a week. So your `urls.txt` and uptime report are public — don't put secret/private URLs in it. Private repos aren't covered by the free path yet.

```yaml
- uses: patilakshay111/zero-cold-start@v1
  with:
    urls: |
      https://my-api.onrender.com
      https://portfolio.onrender.com/health
    fail-on-error: true   # down URL => failed run => GitHub emails you
```

No tool can *promise* zero cold starts — ZeroColdStart is how you chase it:
relentless 5-minute heartbeats, instant failure emails, and a run-by-run record.

## See it in action

A real monitoring repo, generated from the template — status card + table,
updated every 5 minutes, zero YAML touched:

![Live uptime report — 2 services UP, self-updating](./docs/demo-report.png)

## Why ZeroColdStart (vs single-URL pingers)

| | ZeroColdStart | `awake-action` / `uptime` / `ping-url` |
| --- | --- | --- |
| URLs per step | **Unlimited** (one step) | One (repeat the step per URL) |
| Machine outputs (`up`/`down`/`all-up`/`results-json`) | ✅ | ❌ |
| Per-run markdown results table | ✅ | ❌ |
| HEAD-first + GET fallback (~1 KB/ping) | ✅ | ❌ |
| Built-in downtime email (failed run) | ✅ | partial |

## How it works

1. Add the [example workflow](examples/keepalive.yml) to your repo (runs every 5 min).
2. Each run pings **all** your URLs in parallel — `HEAD` first (~1 KB), automatic
   light-`GET` fallback for hosts that reject `HEAD`, 15s abort per request.
3. You get a **markdown results table** on every run + machine outputs
   (`up`, `down`, `all-up`, `results-json`) for follow-up steps.
4. With `fail-on-error: true`, any down URL **fails the run** — and GitHub sends
   you its built-in failed-workflow **email alert**. Zero-config downtime mails.

Pure composite action (YAML + audited bash + curl). No build step, no dependencies,
read every line.

## Inputs

| Input | Default | Purpose |
| --- | --- | --- |
| `urls` | *(required)* | URLs separated by newlines, spaces, or commas |
| `timeout-seconds` | `15` | Abort a single request after N seconds |
| `method` | `HEAD` | `HEAD` (with GET fallback) or `GET` |
| `expect-status` | `2xx` | `2xx`, `3xx`, `any`, or exact codes like `200,301` |
| `fail-on-error` | `false` | Fail the run when anything is down |

## Outputs

| Output | Meaning |
| --- | --- |
| `up` / `down` | Counts |
| `all-up` | `"true"` when everything passed |
| `results-json` | `[{"url","ok","status","ms"}]` for alerts/dashboards |

## Alerting recipes

**Email (built-in):** `fail-on-error: true` → GitHub emails you on failure. Done.

**Slack:**
```yaml
- name: Notify Slack
  if: steps.ping.outputs.all-up != 'true'
  run: curl -X POST -H 'Content-type: application/json' --data '{"text":"KeepAlive: ${{ steps.ping.outputs.down }} URL(s) down"}' ${{ secrets.SLACK_WEBHOOK }}
```

**Discord:** same idea with `{"content": "..."}` to `${{ secrets.DISCORD_WEBHOOK }}`.

## Stay enabled forever (auto-heartbeat)

GitHub auto-disables scheduled workflows in repos quiet for 60 days.
`examples/keep-schedule-alive.yml` fixes it: copy it into your repo and it
checks weekly — if your last commit is 45+ days old, it pushes an empty
heartbeat commit, resetting the clock. Set-and-forget, zero maintenance.

## Central scheduler (for template fleets)

GitHub's `schedule` trigger is best-effort (delays at crowded boundaries,
silently dropped runs, auto-disable after 60 idle days). For template-generated
repos, `coordinator/` in this repo implements the standard fix: one external
cron calls one authenticated endpoint every 5 minutes, and the coordinator
fans out `workflow_dispatch` to every opted-in repo via a GitHub App
installation token — no user PATs, no per-repo crons, no duplicate pings.
See [`coordinator/README.md`](./coordinator/README.md) for App permissions,
deployment, and the exact cron request. The template ships the opt-in marker,
the `coordinator-ping.yml` workflow, and the one-click Install button.

## Roadmap

- `keepalive-key` input → report results to the
  [KeepAlive dashboard](https://github.com/patilakshay111/keepalive-pinger)
  (history, uptime %, status badges).
- Built-in email/SMS notifications.

## Contributing

PRs welcome — see [CONTRIBUTING.md](./CONTRIBUTING.md). Report vulnerabilities
privately per [SECURITY.md](./SECURITY.md).

New here? Start with a
[`good first issue`](https://github.com/patilakshay111/zero-cold-start/issues?q=is%3Aopen+is%3Aissue+label%3A%22good+first+issue%22)
— scoped to ~1 hour, maintainer responds within 24h.

## Contributors

Thanks to everyone keeping the free tier awake 🌙

<a href="https://github.com/patilakshay111/zero-cold-start/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=patilakshay111/zero-cold-start" alt="Contributors" />
</a>

## Star History

If this keeps your apps awake, a ⭐ helps others find it.

[![Star History Chart](https://api.star-history.com/svg?repos=patilakshay111/zero-cold-start&type=Date)](https://star-history.com/#patilakshay111/zero-cold-start&Date)

## License

**Non-commercial.** Free for personal, hobby, research, education, and
nonprofit use under the [PolyForm Noncommercial 1.0.0](./LICENSE) license.
Commercial use requires written permission — contact asp7276@gmail.com.


## Troubleshooting FAQ

### Why does my Render free-tier service still sleep?
- Render free-tier web services spin down after 15 minutes of inactivity. Ensure your ping interval is shorter than 15 minutes (e.g., every 10–14 minutes).

### Why are scheduled pings slightly delayed?
- Hosted cron schedulers (such as GitHub Actions or external cron services) can experience queue jitter of a few minutes during peak windows.

### What if the target endpoint rejects `HEAD` requests?
- Some frameworks or endpoints return `405 Method Not Allowed` for `HEAD`. Configure a `GET` health-check endpoint (such as `/health` or `/`) as a fallback.
