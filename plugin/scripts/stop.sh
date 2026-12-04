#!/usr/bin/env bash
# Stop hook. Refreshes the session breadcrumb and, when the periodic interval
# has passed and the transcript has grown enough, starts a background distill.
# Never blocks and never prints a decision. Always exits 0.

set -uo pipefail
if [ -n "${VAULT_LOGGER_ACTIVE:-}" ] || [ -n "${CLAUDE_TEAMS_TEAMMATE:-}" ]; then
  exit 0
fi

_here=$(cd "$(dirname "$0")" && pwd)
# shellcheck source-path=SCRIPTDIR
# shellcheck source=lib.sh
. "$_here/lib.sh"

trap 'exit 0' EXIT

if ! command -v jq >/dev/null 2>&1; then
  log_error stop "jq missing"
  exit 0
fi

HOOK_INPUT=$(cat || true)
HOOK_SID=$(printf '%s' "$HOOK_INPUT" | jq -r '.session_id // empty' 2>/dev/null || true)
HOOK_TX=$(printf '%s' "$HOOK_INPUT" | jq -r '.transcript_path // empty' 2>/dev/null || true)
HOOK_CWD=$(printf '%s' "$HOOK_INPUT" | jq -r '.cwd // empty' 2>/dev/null || true)
if [ -z "$HOOK_CWD" ]; then
  HOOK_CWD=$PWD
fi
if ! safe_sid "$HOOK_SID"; then
  log_error stop "missing or unsafe session id"
  exit 0
fi

mkdir -p "$VAULT_PENDING_DIR" 2>/dev/null || {
  log_error stop "cannot create pending dir"
  exit 0
}

bc="$VAULT_PENDING_DIR/$HOOK_SID.json"
last=0
started=""
stored=0
if [ -f "$bc" ]; then
  last=$(jq -r '.last_distilled_at // 0' "$bc" 2>/dev/null || echo 0)
  started=$(jq -r '.started_date // empty' "$bc" 2>/dev/null || true)
  stored=$(jq -r '.transcript_bytes // 0' "$bc" 2>/dev/null || echo 0)
fi
case "$last" in
  ''|*[!0-9]*) last=0 ;;
esac
case "$stored" in
  ''|*[!0-9]*) stored=0 ;;
esac
if [ -z "$started" ]; then
  started=$(date '+%Y-%m-%d')
fi

now=$(date +%s)
tx_size=0
if [ -n "$HOOK_TX" ] && [ -f "$HOOK_TX" ]; then
  tx_size=$(file_bytes "$HOOK_TX")
fi

# The first turn seeds the clock and the size so a brand-new session does
# not distill immediately. Later turns wait for both the interval and growth.
trigger=0
if [ "$last" -eq 0 ]; then
  last=$now
  stored=$tx_size
else
  growth=$((tx_size - stored))
  if [ "$growth" -lt 0 ]; then
    growth=0
  fi
  if [ $((now - last)) -ge "$VAULT_PERIODIC_SECONDS" ] && [ "$growth" -ge "$VAULT_PERIODIC_MIN_GROWTH" ]; then
    trigger=1
    last=$now
    stored=$tx_size
  fi
fi

if ! write_breadcrumb "$bc" "$HOOK_SID" "$HOOK_TX" "$HOOK_CWD" "$now" "$last" "$started" "$stored"; then
  log_error stop "breadcrumb write failed"
  exit 0
fi

if [ "$trigger" -eq 1 ]; then
  log stop "periodic distill due for $HOOK_SID"
  vault_spawn "$_here/flush.sh" "$HOOK_SID" "$HOOK_TX" "$HOOK_CWD" periodic \
    || log_error stop "could not start flush"
fi
exit 0
