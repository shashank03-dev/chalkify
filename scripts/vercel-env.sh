#!/usr/bin/env bash
# Copies Chalkify's production settings from the local env files into the linked Vercel project (Production only).
# Values go through stdin and are stored as secrets (NEXT_PUBLIC_ ones as config); no value is printed. Run it yourself from the repo root:
#   bash scripts/vercel-env.sh
# Auth values come from .env.production.local (its own BETTER_AUTH_SECRET and BETTER_AUTH_URL), the rest from
# .env.local. DATABASE_URL is left alone: the Neon integration already sets it for Production.
set -euo pipefail
cd "$(dirname "$0")/.."

VERCEL="npx --yes vercel@68.0.0"
PROD_FILE=.env.production.local
DEV_FILE=.env.local

# name|file|required(1) or optional(0)
VARS=(
  "BETTER_AUTH_SECRET|$PROD_FILE|1"
  "BETTER_AUTH_URL|$PROD_FILE|1"
  "GOOGLE_CLIENT_ID|$DEV_FILE|1"
  "GOOGLE_CLIENT_SECRET|$DEV_FILE|1"
  "STORAGE_ENDPOINT|$DEV_FILE|1"
  "STORAGE_BUCKET|$DEV_FILE|1"
  "STORAGE_ACCESS_KEY_ID|$DEV_FILE|1"
  "STORAGE_SECRET_ACCESS_KEY|$DEV_FILE|1"
  "DEEPGRAM_API_KEY|$DEV_FILE|1"
  "OPENAI_API_KEY|$DEV_FILE|1"
  "OPENAI_BASE_URL|$DEV_FILE|1"
  "OPENAI_MODELS|$DEV_FILE|1"
  "NEXT_PUBLIC_TLDRAW_LICENSE_KEY|$DEV_FILE|1"
  "SEARCH_URL|$DEV_FILE|0"
  "SEARCH_KEY|$DEV_FILE|0"
  "SEARCH_FALLBACK_URL|$DEV_FILE|0"
  "SEARCH_FALLBACK_KEY|$DEV_FILE|0"
  "GEMINI_API_KEYS|$DEV_FILE|0"
  "GEMINI_API_KEY|$DEV_FILE|0"
  "LLM_ORDER|$DEV_FILE|0"
  "NEXT_PUBLIC_SENTRY_DSN|$DEV_FILE|0"
)

# The value of KEY in FILE, without surrounding quotes; empty when unset.
value_of() {
  local line
  line=$(grep -E "^$1=" "$2" 2>/dev/null | tail -n 1 || true)
  line=${line#*=}
  line=${line%\"}; line=${line#\"}
  line=${line%\'}; line=${line#\'}
  printf '%s' "$line"
}

missing=0
for entry in "${VARS[@]}"; do
  IFS='|' read -r name file required <<<"$entry"
  v=$(value_of "$name" "$file")
  if [[ -z "$v" ]]; then
    if [[ "$required" == 1 ]]; then echo "MISSING  $name (expected in $file)"; missing=1; else echo "skipped  $name (not set in $file)"; fi
    continue
  fi
  if [[ "$name" == "BETTER_AUTH_URL" && "$v" != "https://chalkify.vercel.app" ]]; then
    echo "MISSING  BETTER_AUTH_URL in $PROD_FILE must be exactly https://chalkify.vercel.app"; missing=1; continue
  fi
  # NEXT_PUBLIC_ values are sent to every browser, so Vercel stores them as config, not as a secret.
  type=secret; [[ "$name" == NEXT_PUBLIC_* ]] && type=config
  printf '%s' "$v" | $VERCEL env add "$name" --environment production --type "$type" --force >/dev/null
  echo "set      $name"
done

[[ $missing == 0 ]] && echo "Done. Next: bash scripts/deploy.sh (a build only sees the variables it was built with)" || { echo "Some required values are missing: nothing else changed for them."; exit 1; }
