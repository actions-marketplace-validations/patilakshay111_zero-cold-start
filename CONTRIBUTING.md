# Contributing to ZeroColdStart

Thanks for helping keep the free tier awake! This is a small, auditable
codebase on purpose — please keep it that way.

## Ways to contribute

- **Bug reports:** open an issue with the failing URLs pattern (redact secrets),
  expected vs actual behavior, and the run link.
- **Ideas:** open a feature-request issue first for anything beyond a typo fix,
  so we agree on scope before you write code.
- **Docs:** README clarity improvements are always welcome.
- **Code:** fork → branch → PR. Keep it bash + curl (no new runtimes).

## Local development

Requirements: `bash`, `curl`, `git`. (Git Bash on Windows works.)

```bash
# syntax check
bash -n ping.sh

# live test: 1 up, 1 down expected, exit 0
INPUT_URLS="https://example.com https://example.com/does-not-exist-12345" \
INPUT_TIMEOUT_SECONDS=15 INPUT_METHOD=HEAD INPUT_EXPECT_STATUS=2xx \
INPUT_FAIL_ON_ERROR=false bash ping.sh

# fail path: expect exit 1
INPUT_URLS="https://example.com/does-not-exist-12345" \
INPUT_TIMEOUT_SECONDS=15 INPUT_METHOD=HEAD INPUT_EXPECT_STATUS=2xx \
INPUT_FAIL_ON_ERROR=true bash ping.sh
```

The repo CI (`.github/workflows/ci.yml`) runs the same checks on
`ubuntu-latest` plus output assertions — your PR must stay green.

## Pull request rules

- One concern per PR. No drive-by refactors.
- No new dependencies. No Node, no Docker, no build step — ever.
- Update README inputs/outputs tables if you touch `action.yml`.
- Add a CI assertion if you change `ping.sh` behavior.
- Keep it readable: this script is the product's trust anchor.

## Releases (maintainers)

- `main` is always releasable. Tag `vX.Y.Z`, move the major tag (`v1`),
  then (re)create the GitHub release. Users pin `@v1`.
- Marketplace publishing is a manual tick on the release page.

## Code of conduct

See [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md). Be kind, stay on-topic.
