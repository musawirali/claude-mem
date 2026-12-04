#!/usr/bin/env bash
# orphan-drain.sh [current-session-id]
# Flushes stale breadcrumbs one at a time. SessionStart detaches one of these.
# The orphans lock means two sessions cannot drain the same queue at once.
# A live session refreshes its breadcrumb on every Stop, so a breadcrumb older
# than VAULT_PERIODIC_SECONDS has had no Stop and is treated as orphaned.
# The session being started is skipped even when its breadcrumb is old (resume).

set -uo pipefail

_here=$(cd "$(dirname "$0")" && pwd)
# shellcheck source-path=SCRIPTDIR
# shellcheck source=lib.sh
. "$_here/lib.sh"

CURRENT="${1:-}"
HELD=0
# shellcheck disable=SC2329
on_exit() {
  if [ "$HELD" -eq 1 ]; then
    release_lock orphans || true
    HELD=0
  fi
}
trap on_exit EXIT

if ! acquire_lock orphans "$VAULT_LOCK_ONCE"; then
  log orphan-drain "lock busy; another drain is running"
  exit 0
fi
HELD=1

if ! command -v jq >/dev/null 2>&1; then
  log_error orphan-drain "jq missing"
  exit 0
fi

mkdir -p "$VAULT_PENDING_DIR" 2>/dev/null || {
  log_error orphan-drain "cannot create pending dir"
  exit 0
}

now=$(date +%s)
had=0
shopt -q nullglob || had=1
shopt -s nullglob
set -- "$VAULT_PENDING_DIR"/*.json
[ "$had" -eq 1 ] && shopt -u nullglob

for bc in "$@"; do
  [ -f "$bc" ] || continue
  bsid=$(jq -r '.session_id // empty' "$bc" 2>/dev/null || true)
  if [ -z "$bsid" ]; then
    log_error orphan-drain "breadcrumb missing session id"
    rm -f "$bc"
    continue
  fi
  if [ -n "$CURRENT" ] && [ "$bsid" = "$CURRENT" ]; then
    continue
  fi
  bup=$(jq -r '.updated_at // 0' "$bc" 2>/dev/null || echo 0)
  case "$bup" in
    ''|*[!0-9]*) bup=0 ;;
  esac
  age=$((now - bup))
  if [ "$age" -lt "$VAULT_PERIODIC_SECONDS" ]; then
    continue
  fi
  btx=$(jq -r '.transcript_path // empty' "$bc" 2>/dev/null || true)
  bcwd=$(jq -r '.cwd // empty' "$bc" 2>/dev/null || true)
  log orphan-drain "flushing orphan $bsid (age ${age}s)"
  bash "$_here/flush.sh" "$bsid" "$btx" "$bcwd" final || log_error orphan-drain "flush failed for $bsid"
done

exit 0
