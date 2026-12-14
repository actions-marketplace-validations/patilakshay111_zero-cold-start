# Security Policy

## Reporting a vulnerability

**Do not open a public issue.** Email asp7276@gmail.com with:

- What you found and which tag/commit it affects
- Steps to reproduce (redact any secrets)
- Your assessment of impact

You will get a first response within 7 days. If confirmed, a fix ships before
any public disclosure, and you will be credited unless you prefer otherwise.

## Scope

- `ping.sh` (URL handling, curl flags, output handling)
- `action.yml` (inputs/outputs wiring)
- Example workflows under `examples/`

Out of scope: availability of third-party sites being pinged, GitHub Actions
runner infrastructure itself.

## Supported versions

Only the latest `@v1` release is supported. Pin `patilakshay111/zero-cold-start@v1`.
