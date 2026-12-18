#!/usr/bin/env bash
# Deploy the current directory to Vercel production and record the deployed URL.
# Requires the pinned Vercel CLI installed from the repository root (npm ci)
# and VERCEL_TOKEN, VERCEL_ORG_ID, VERCEL_PROJECT_ID in the environment.
set -euo pipefail

if [ "$#" -ne 1 ]; then
  echo "Usage: $0 <url-output-file>" >&2
  exit 2
fi

url_file="$1"

missing=0
for name in VERCEL_TOKEN VERCEL_ORG_ID VERCEL_PROJECT_ID; do
  if [ -z "$(printenv "$name" 2>/dev/null || true)" ]; then
    echo "::error::$name is missing or empty. Refusing to deploy." >&2
    missing=1
  fi
done
if [ "$missing" -ne 0 ]; then
  exit 1
fi

log_file="$(mktemp "${TMPDIR:-/tmp}/vercel-deploy.XXXXXX")"
trap 'rm -f "$log_file"' EXIT

status=0
set +e
npx --no-install vercel deploy --prod --yes --token "$VERCEL_TOKEN" 2>&1 | tee "$log_file"
status="${PIPESTATUS[0]}"
set -e

if [ "$status" -ne 0 ]; then
  echo "::error::Vercel deployment failed with exit code $status." >&2
  exit "$status"
fi

url="$(grep -Eo 'https://[A-Za-z0-9._-]+\.vercel\.app[A-Za-z0-9._/-]*' "$log_file" | sed -E 's/[),.;]+$//' | tail -n 1 || true)"
url="${url%$'\r'}"

if [ -z "$url" ]; then
  echo "::error::Could not extract a https://*.vercel.app deployment URL from Vercel output." >&2
  exit 1
fi

printf '%s\n' "$url" > "$url_file"
echo "Deployed URL: $url"
