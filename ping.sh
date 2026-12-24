#!/usr/bin/env bash
#
# ZeroColdStart core: ping every URL, report results.
# Runs on ubuntu-latest (GitHub-hosted). Pure bash + curl, no dependencies.
#
# Env (wired from action.yml inputs):
#   INPUT_URLS            newline/space/comma-separated URLs (required)
#   INPUT_TIMEOUT_SECONDS per-request abort seconds (default 15)
#   INPUT_METHOD          HEAD (with light-GET fallback) or GET (default HEAD)
#   INPUT_EXPECT_STATUS   2xx | 3xx | any | exact list like 200,301 (default 2xx)
#   INPUT_FAIL_ON_ERROR   true/false (default false)
#   KEEPALIVE_SUMMARY_FILE  summary file to append to (default: GITHUB_STEP_SUMMARY)
#
set -uo pipefail

URLS="${INPUT_URLS:?urls input is required}"
TIMEOUT="${INPUT_TIMEOUT_SECONDS:-15}"
METHOD="$(printf '%s' "${INPUT_METHOD:-HEAD}" | tr '[:lower:]' '[:upper:]')"
EXPECT="$(printf '%s' "${INPUT_EXPECT_STATUS:-2xx}" | tr '[:upper:]' '[:lower:]')"
FAIL_ON_ERROR="$(printf '%s' "${INPUT_FAIL_ON_ERROR:-false}" | tr '[:upper:]' '[:lower:]')"
UA="zerocoldstart/1 (+https://github.com/patilakshay111/zero-cold-start)"
SUMMARY_FILE="${KEEPALIVE_SUMMARY_FILE:-${GITHUB_STEP_SUMMARY:-}}"

[[ "$TIMEOUT" =~ ^[0-9]+$ ]] || { echo "::error::timeout-seconds must be a number, got '$TIMEOUT'."; exit 1; }
[[ "$METHOD" == "HEAD" || "$METHOD" == "GET" ]] || { echo "::error::method must be HEAD or GET, got '$METHOD'."; exit 1; }

# Split on commas / whitespace / newlines, drop blanks.
mapfile -t TARGETS < <(printf '%s' "$URLS" | tr ', \t' '\n' | sed '/^[[:space:]]*$/d')
if [ "${#TARGETS[@]}" -eq 0 ]; then
  echo "::error::No URLs found in 'urls' input."
  exit 1
fi

status_ok() { # $1 = numeric status code
  local code="$1"
  case "$EXPECT" in
    any) return 0 ;;
    2xx) [[ "$code" =~ ^2[0-9][0-9]$ ]] ;;
    3xx) [[ "$code" =~ ^3[0-9][0-9]$ ]] ;;
    *)
      local IFS=,
      # shellcheck disable=SC2162
      for want in $EXPECT; do
        [[ "$code" == "$want" ]] && return 0
      done
      return 1
      ;;
  esac
}

ping_one() { # $1 = url, $2 = output file
  local url="$1" out="$2" code="0" tt="0"
  if [ "$METHOD" = "GET" ]; then
    read -r code tt < <(curl -s -o /dev/null -w "%{http_code} %{time_total}" \
      --max-time "$TIMEOUT" -L --header "Range: bytes=0-0" \
      --user-agent "$UA" "$url" 2>/dev/null || echo "000 0")
  else
    read -r code tt < <(curl -s -o /dev/null -w "%{http_code} %{time_total}" \
      --max-time "$TIMEOUT" -IL \
      --user-agent "$UA" "$url" 2>/dev/null || echo "000 0")
    # Hosts rejecting HEAD (405/501) get one light GET instead.
    if [ "$code" = "405" ] || [ "$code" = "501" ]; then
      read -r code tt < <(curl -s -o /dev/null -w "%{http_code} %{time_total}" \
        --max-time "$TIMEOUT" -L --header "Range: bytes=0-0" \
        --user-agent "$UA" "$url" 2>/dev/null || echo "000 0")
    fi
  fi
  [[ "$code" =~ ^[0-9]+$ ]] || code=0
  local ms ok=false
  ms=$(awk -v t="${tt:-0}" 'BEGIN { printf "%d", (t + 0) * 1000 }')
  if status_ok "$code"; then ok=true; fi
  printf '%s\t%s\t%s\t%s\n' "$url" "$ok" "$code" "$ms" >"$out"
}

WORKDIR_JOB="$(mktemp -d)"
trap 'rm -rf "$WORKDIR_JOB"' EXIT

# Ping everything in parallel.
i=0
for target in "${TARGETS[@]}"; do
  ping_one "$target" "$WORKDIR_JOB/$i.out" &
  i=$((i + 1))
done
wait

# Aggregate in input order.
up=0
down=0
json="["
first=1
summary="| URL | Status | Latency | Result |\n| --- | --- | --- | --- |\n"
i=0
for target in "${TARGETS[@]}"; do
  IFS=$'\t' read -r got_url ok code ms <"$WORKDIR_JOB/$i.out"
  i=$((i + 1))
  if [ "$ok" = "true" ]; then
    up=$((up + 1))
    result="UP"
  else
    down=$((down + 1))
    result="DOWN"
    echo "::warning::DOWN $got_url (HTTP $code, ${ms}ms)"
  fi
  eu=$(printf '%s' "$got_url" | sed 's/\\/\\\\/g; s/"/\\"/g')
  display_url=$(printf '%s' "$got_url" | tr '\r\n' '  ' | sed 's/|/\\|/g')
  [ "$first" -eq 0 ] && json="$json,"
  json="$json{\"url\":\"$eu\",\"ok\":$ok,\"status\":$code,\"ms\":$ms}"
  first=0
  summary="$summary| $display_url | \`$code\` | ${ms}ms | $result |\n"
done
json="$json]"
all_up="false"
[ "$down" -eq 0 ] && all_up="true"

# Job summary (visible on every run).
if [ -n "$SUMMARY_FILE" ]; then
  {
    printf '## KeepAlive — %d up / %d down\n\n' "$up" "$down"
    printf '%b\n' "$summary"
  } >>"$SUMMARY_FILE"
else
  printf 'KeepAlive: %d up / %d down\n' "$up" "$down"
  printf '%b' "$summary"
fi

# Machine-readable outputs (skipped outside Actions, e.g. local testing).
if [ -n "${GITHUB_OUTPUT:-}" ]; then
  {
    echo "up=$up"
    echo "down=$down"
    echo "all-up=$all_up"
    echo "results-json=$json"
  } >>"$GITHUB_OUTPUT"
fi

echo "KeepAlive: $up up / $down down."

if [ "$down" -gt 0 ] && [ "$FAIL_ON_ERROR" = "true" ]; then
  echo "::error::$down URL(s) down."
  exit 1
fi
exit 0
