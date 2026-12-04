#!/usr/bin/env bash
# SessionEnd hook. Starts a final distill and returns at once so logout is
# not held open. Abrupt exits never reach here; the orphan drain covers those.
# Always exits 0. No matcher: every end reason (clear, logout, and the rest)
# should be written up.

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
  log_error session-end "jq missing"
  exit 0
fi

HOOK_INPUT=$(cat || true)
HOOK_SID=$(printf '%s' "$HOOK_INPUT" | jq -r '.session_id // empty' 2>/dev/null || true)
HOOK_TX=$(printf '%s' "$HOOK_INPUT" | jq -r '.transcript_path // empty' 2>/dev/null || true)
HOOK_CWD=$(printf '%s' "$HOOK_INPUT" | jq -r '.cwd // empty' 2>/dev/null || true)
HOOK_REASON=$(printf '%s' "$HOOK_INPUT" | jq -r '.reason // "other"' 2>/dev/null || true)
if [ -z "$HOOK_CWD" ]; then
  HOOK_CWD=$PWD
fi
if ! safe_sid "$HOOK_SID"; then
  log_error session-end "missing or unsafe session id"
  exit 0
fi

log session-end "spawning flush for $HOOK_SID ($HOOK_REASON)"
vault_spawn "$_here/flush.sh" "$HOOK_SID" "$HOOK_TX" "$HOOK_CWD" final \
  || log_error session-end "could not start flush"
exit 0
