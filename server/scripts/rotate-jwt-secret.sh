#!/usr/bin/env bash
# Replace JWT_SECRET in the LIVE API's .env. Run ON THE VPS, by the owner, outside
# patient hours. Never prints a secret. From this PC:
#   ssh <user>@<vps> 'bash -s' < server/scripts/rotate-jwt-secret.sh
#
# What it ends: access cookies (15 min; both apps renew them silently from the
# refresh token, which does not depend on this secret) and any patient-access SMS
# code not yet entered (10 min; the doctor asks for a new one).
#
# The old .env is put back if the API does not answer 401 afterwards.
set -euo pipefail

# One block, so bash has read all of it before anything runs, and no command in it
# (pm2) can swallow the rest of a script that arrives on stdin.
main() {

ENV_FILE="${ENV_FILE:-/root/muqsit/server/.env}"
API_URL="${API_URL:-https://api.muqsithealthsystem.com/api/patients}"
WAIT_SECONDS="${WAIT_SECONDS:-90}"

fail() { echo "STOPPED: $*" >&2; exit 1; }
# With no cookie a healthy API answers 401 (the same check as deploy.yml).
status() { curl -s -o /dev/null --max-time 10 -w '%{http_code}' "$API_URL" || true; }
healthy() {
  local deadline=$((SECONDS + WAIT_SECONDS)) ok=0
  # Three in a row: the old process may answer once more while it is stopping.
  while ((SECONDS < deadline)); do
    if [[ "$(status)" == 401 ]]; then ok=$((ok + 1)); else ok=0; fi
    ((ok >= 3)) && return 0
    sleep 2
  done
  return 1
}

[[ -f "$ENV_FILE" ]] || fail "no file $ENV_FILE"
for c in openssl pm2 curl; do command -v "$c" >/dev/null || fail "$c is not installed"; done
[[ "$(grep -c '^JWT_SECRET=' "$ENV_FILE")" == 1 ]] || fail "expected exactly one JWT_SECRET= line; nothing changed"
[[ "$(status)" == 401 ]] || fail "the API is not healthy before the change; nothing changed"
# A value held by pm2 wins over .env, so changing the file would do nothing.
if pm2 jlist | grep -q '"JWT_SECRET"'; then
  fail "pm2 itself holds a JWT_SECRET, which wins over .env; nothing changed"
fi

umask 077
backup="$ENV_FILE.before-jwt-$(date +%Y%m%d-%H%M%S)"
cp -p "$ENV_FILE" "$backup"
chmod 600 "$backup"

new="$(openssl rand -hex 48)"
[[ ${#new} == 96 ]] || fail "could not make a new secret; nothing changed"
tmp="$(mktemp "$ENV_FILE.XXXXXX")"
trap 'rm -f "${tmp:-}"' EXIT
while IFS= read -r line || [[ -n "$line" ]]; do
  case "$line" in
    JWT_SECRET=*) printf 'JWT_SECRET="%s"\n' "$new" ;;
    *) printf '%s\n' "$line" ;;
  esac
done < "$ENV_FILE" > "$tmp"
unset new
# Written into the same file, so its owner and mode stay as they were.
cat "$tmp" > "$ENV_FILE"

echo "New secret written. Restarting (the app is away for some seconds)..."
if pm2 restart all >/dev/null && healthy; then
  echo "DONE: the API answers with the new secret."
  echo "Sign in once to check, then delete the old copy: rm $backup"
  exit 0
fi

echo "The API did not answer. Putting the old secret back..." >&2
cat "$backup" > "$ENV_FILE"
pm2 restart all >/dev/null || true
healthy && fail "rolled back: the API answers with the OLD secret"
fail "rolled back, but the API STILL does not answer. Look now: pm2 logs"
}

main </dev/null
