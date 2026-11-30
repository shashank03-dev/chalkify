#!/usr/bin/env bash
# Safe production deploy for Chalkify: bash scripts/deploy.sh
#
# 1. Only a committed tree goes out (so what is live is always a commit you can go back to).
# 2. Lint, types, and unit tests with coverage must pass here first. The production build (with migrations, from
#    vercel.json) runs on Vercel; if it fails, nothing is made live.
# 3. The new build is deployed WITHOUT the live address, and tested at its own URL. If any check fails, it is never
#    promoted: chalkify.vercel.app keeps serving the last good build and nobody sees the broken one.
# 4. Only then it is promoted, and the live address is checked again. If that fails, it rolls back to the build that
#    was live before.
set -euo pipefail
cd "$(dirname "$0")/.."

VERCEL="npx --yes vercel@68.0.0"
LIVE=https://chalkify.vercel.app
step() { printf '\n== %s\n' "$1"; }
fail() { printf '\nSTOPPED: %s\n' "$1" >&2; exit 1; }

step "Working tree"
[[ -z "$(git status --porcelain)" ]] || fail "uncommitted changes. Commit them first, so the live site matches a commit."
echo "clean at $(git rev-parse --short HEAD)"

step "Checks on this Mac"
pnpm -s lint || fail "lint"
pnpm -s typecheck || fail "types"
pnpm -s test:coverage >/dev/null || fail "unit tests or coverage (run: pnpm test:coverage)"
echo "lint, types, tests and coverage pass"

step "Live build now (to roll back to)"
# awk reads to the end (an early exit would break the pipe and stop the script with no message).
before=$($VERCEL inspect "${LIVE#https://}" 2>&1 | awk '$1=="url" && !u {u=$2} END {print u}' || true)
[[ -n "$before" ]] && echo "$before" || echo "none (first deploy)"

step "Build on Vercel, not live yet"
out=$($VERCEL deploy --prod --skip-domain --yes 2>&1) || { echo "$out" | tail -20; fail "the Vercel build failed. Nothing changed for users."; }
url=$(grep -oE 'https://chalkify-[a-z0-9]+-[a-z0-9-]+\.vercel\.app' <<<"$out" | sed -n 1p || true)
[[ -n "$url" ]] || { echo "$out" | tail -20; fail "could not read the new build's URL. Nothing changed for users."; }
echo "$url"

# status PATH [curl args...]: the HTTP status of PATH on the new build (through its deployment protection).
status() { local p=$1; shift; $VERCEL curl "$p" --deployment "$url" -- -s -o /dev/null -w '%{http_code}' "$@" 2>/dev/null || echo 000; }
expect() { local want=$1 p=$2; shift 2; local got; got=$(status "$p" "$@"); [[ "$got" == "$want" ]] && echo "ok    $want $p" || { echo "BAD   $p answered $got, want $want"; bad=1; }; }

step "Smoke test the new build"
bad=0
health=$($VERCEL curl /api/health --deployment "$url" -- -s 2>/dev/null || true)
echo "health $health"
[[ "$health" == *'"ok":true'* ]] || { echo "BAD   /api/health is not ok (database, model or voice missing)"; bad=1; }
for p in / /sign-in /privacy /terms; do expect 200 "$p"; done
expect 307 /start
body='{"recent":"a","fresh":"a","board":[]}'
for p in /api/board/decide /api/asr/token /api/board/research /api/shares/t1; do expect 401 "$p" -X POST -H 'content-type: application/json' -d "$body"; done
# Share links: public, but a made-up one is a plain 404 (page and data).
expect 404 /s/AAAAAAAAAAAAAAAAAAAAAA
expect 404 /api/s/AAAAAAAAAAAAAAAAAAAAAA/board
[[ $bad == 0 ]] || fail "the new build failed its checks and was NOT made live. $LIVE still serves ${before:-the previous build}."

step "Make it live"
$VERCEL promote "$url" --yes >/dev/null || fail "promote failed. $LIVE still serves ${before:-the previous build}."
sleep 5
live=$(curl -s "$LIVE/api/health" || true)
echo "live health $live"
if [[ "$live" != *'"ok":true'* ]]; then
  [[ -n "$before" ]] || fail "the live site is unhealthy and there is no earlier build to roll back to."
  $VERCEL rollback "$before" --yes >/dev/null && fail "the live site was unhealthy after promoting, so it was rolled back to $before."
  fail "the live site is unhealthy and the rollback failed: run  npx vercel@68.0.0 rollback $before"
fi
printf '\nLIVE: %s is %s (commit %s). To undo: npx vercel@68.0.0 rollback %s\n' "$LIVE" "$url" "$(git rev-parse --short HEAD)" "${before:-<none>}"
