#!/usr/bin/env bash
# Poll a deployed Vercel URL until it returns HTTP 200 or the timeout expires.
# Usage: vercel-smoke-test.sh <deployed-url> [path] [timeout-seconds]
set -euo pipefail

if [ "$#" -lt 1 ] || [ -z "${1:-}" ]; then
  echo "Usage: $0 <deployed-url> [path] [timeout-seconds]" >&2
  exit 2
fi

base_url="${1%/}"
path="${2:-/}"
timeout_seconds="${3:-60}"

case "$base_url" in
  http://*|https://*) ;;
  *)
    echo "Smoke test: invalid deployed URL: $base_url" >&2
    exit 2
    ;;
esac

case "$path" in
  /*) ;;
  *) path="/$path" ;;
esac

case "$timeout_seconds" in
  ''|*[!0-9]*)
    echo "Smoke test: timeout-seconds must be a non-negative integer: $timeout_seconds" >&2
    exit 2
    ;;
esac

target="${base_url}${path}"
interval=5
max_attempts=$(( (timeout_seconds + interval - 1) / interval ))
if [ "$max_attempts" -lt 1 ]; then
  max_attempts=1
fi

attempt=0
code="000"
while [ "$attempt" -lt "$max_attempts" ]; do
  attempt=$((attempt + 1))
  code="$(curl -sS -L -o /dev/null -w '%{http_code}' --connect-timeout 10 --max-time 20 "$target" 2>/dev/null || true)"
  if [ "$code" = "200" ]; then
    echo "Smoke test passed: GET $target -> HTTP 200 (attempt $attempt/$max_attempts)"
    exit 0
  fi
  echo "Smoke test attempt $attempt/$max_attempts: GET $target -> HTTP ${code:-000}"
  if [ "$attempt" -lt "$max_attempts" ]; then
    sleep "$interval"
  fi
done

echo "::error::Smoke test failed: GET $target did not return HTTP 200 within ${timeout_seconds}s (last status: ${code:-000})." >&2
exit 1
