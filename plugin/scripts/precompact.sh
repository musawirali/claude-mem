#!/usr/bin/env bash
# PreCompact hook. The session is about to lose context, so distill now even
# if the periodic interval and growth gate have not been met. Periodic mode
# leaves the breadcrumb in place because the session continues. Always exits 0.
# No matcher: both manual and automatic compaction should snapshot memory.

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
  log_error precompact "jq missing"
  exit 0
fi

HOOK_INPUT=$(cat || true)
HOOK_SID=$(printf '%s' "$HOOK_INPUT" | jq -r '.session_id // empty' 2>/dev/null || true)
HOOK_TX=$(printf '%s' "$HOOK_INPUT" | jq -r '.transcript_path // empty' 2>/dev/null || true)
HOOK_CWD=$(printf '%s' "$HOOK_INPUT" | jq -r '.cwd // empty' 2>/dev/null || true)
HOOK_COMPACT=$(printf '%s' "$HOOK_INPUT" | jq -r '.compaction_type // "auto"' 2>/dev/null || true)
if [ -z "$HOOK_CWD" ]; then
  HOOK_CWD=$PWD
fi
if ! safe_sid "$HOOK_SID"; then
  log_error precompact "missing or unsafe session id"
  exit 0
fi

log precompact "spawning periodic flush for $HOOK_SID ($HOOK_COMPACT)"
vault_spawn "$_here/flush.sh" "$HOOK_SID" "$HOOK_TX" "$HOOK_CWD" periodic \
  || log_error precompact "could not start flush"
exit 0
