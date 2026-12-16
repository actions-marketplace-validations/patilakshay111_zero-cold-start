# ZeroColdStart — launch log

## Product (shipped)

- **Action repo:** https://github.com/patilakshay111/zero-cold-start
  (`action.yml` + audited `ping.sh`, composite action, no deps)
- **Template repo:** https://github.com/patilakshay111/zero-cold-start-template
  (`urls.txt`, `settings.txt`, `coordinator-ping.yml`, `ping.yml` fallback,
  `scripts/report.py`, opt-in marker, Install button, `docs/CENTRAL-SCHEDULER.md`)
- **Central coordinator:** `coordinator/` in the action repo, live at
  https://zero-cold-start.onrender.com (`/healthz` green). One cron-job.org
  tick every 5 min → `workflow_dispatch` fan-out via GitHub App installation
  token. 31 stdlib tests green, wired into CI.
- **GitHub App:** `zero-cold-start-scheduler` (App ID 6226946) — Actions
  read+write, Contents read-only (marker only), Metadata read-only. Default
  install mode: **Only select repositories** (All repositories is optional for
  auto-enrollment of future clones).
- **Live monitors:** `my-uptime-monitor-v2` onboarded (central dispatch);
  template showcase repo dispatching green (13s runs).

## Releases

- `v1.0.0` — initial marketplace release
- `v1.1.0` — central coordinator (latest feature release)
- `v1.1.1` — marketplace-indexed description (current `v1` pointer)
- **Marketplace:** https://github.com/marketplace/actions/zerocoldstart
  (live, v1.1.1; set Primary = Monitoring, Secondary = Utilities in the
  publisher portal)

## Profile

- https://github.com/patilakshay111/patilakshay111 — ZeroColdStart in the
  Live/Deployed line + featured project #6 with Marketplace badge.

## SEO / discoverability (done in-repo)

- GitHub topics on `zero-cold-start`, `zero-cold-start-template`,
  `keepalive-pinger` (uptime-monitor, render, cold-start, keep-alive,
  github-actions, free-tier, …)
- Keyword-rich repo descriptions + README first paragraph
  ("keep Render free app from sleeping", "30–60 second cold start",
  "UptimeRobot alternative").
- `llms.txt` at repo root for LLM indexing.

## Launch posts (published)

- **DEV tutorial:** https://dev.to/akshay_spatil_bf9ee3ee00/keep-your-free-tier-apps-awake-forever-free-5-minute-setup-1916
  (tags: render, githubactions, tutorial, webdev)
- **Hacker News:** scheduled for later (Show HN title + first comment ready).
- **r/SideProject, X (×2), LinkedIn:** posted by owner.
- **Stack Overflow:** `75741942` answered; `75340700` next (max 2/day).

## Awesome-list PRs (filed, awaiting merge)

- https://github.com/AlertSleep/awesome-uptime-monitoring/pull/32
- https://github.com/sdras/awesome-actions/pull/1124 (28k⭐ list, slow merges)

## More threads to answer (open, low competition)

- SO: `77858149`, `79939457`, `79982257`, `77263180`
- Reddit: r/webdev render-sleep thread, r/Backend cold-start thread,
  r/SideProject keep-awake thread, r/developer sleeping-backend thread
- GitHub Community discussion `197645` (Render sleep)

## Next scope of work

1. **Finish the drip:** HN (scheduled), remaining SO answers, Indie Hackers
   milestone post, Render Discord showcase, Product Hunt launch.
2. **Follow up on PRs:** check #32/#1124 weekly; answer maintainer nits fast.
3. **Marketplace portal:** confirm Monitoring + Utilities categories.
4. **Kill the wedge leftovers:** migrate `my-uptime-monitor` (v1) onto the
   coordinator or archive it; keep one live demo repo.
5. **Product v2 (SaaS vision):** `keepalive-key` check-in + history graphs on
   the Next.js dashboard app.
6. **Measure:** track stars, marketplace installs, template uses, DEV views;
   double down on whichever channel converts.
