#!/usr/bin/env bash
# flush.sh <session_id> <transcript_path> <cwd> [final|periodic]
# Distills one session into the vault. final (session end, orphan drain) waits
# for the distill lock and then removes the breadcrumb. periodic (Stop,
# PreCompact) skips when the lock is busy and leaves the breadcrumb.
# The condensed transcript is scrubbed. A raw transcript is never sent.
# Always exits 0: a background distill must not surface as a hook failure.

set -uo pipefail

_here=$(cd "$(dirname "$0")" && pwd)
# shellcheck source-path=SCRIPTDIR
# shellcheck source=lib.sh
. "$_here/lib.sh"
# shellcheck source-path=SCRIPTDIR
# shellcheck source=place.sh
. "$_here/place.sh"

SID="${1:-}"
TRANSCRIPT="${2:-}"
CWD="${3:-}"
MODE="${4:-final}"
HELD=0
CONDENSED=""
PROMPT_FILE=""

# shellcheck disable=SC2329 # invoked from the EXIT trap
on_exit() {
  [ -n "$CONDENSED" ] && rm -f "$CONDENSED"
  [ -n "$PROMPT_FILE" ] && rm -f "$PROMPT_FILE"
  if [ "$HELD" -eq 1 ]; then
    release_lock distill || true
    HELD=0
  fi
  exit 0
}
trap on_exit EXIT

case "$MODE" in
  final|periodic) ;;
  *)
    log_error flush "bad mode $MODE"
    MODE=final
    ;;
esac

if ! safe_sid "$SID"; then
  log_error flush "missing or unsafe session id"
  exit 0
fi

if [ ! -d "$VAULT_DIR" ]; then
  log_error flush "vault missing: $VAULT_DIR"
  exit 0
fi

if [ -z "${VAULT_CLAUDE_BIN:-}" ] || [ ! -x "$VAULT_CLAUDE_BIN" ]; then
  log_error flush "claude binary missing (${VAULT_CLAUDE_BIN:-unset})"
  exit 0
fi

bc="$VAULT_PENDING_DIR/$SID.json"

# drop_final_markers
# The final flush removes the breadcrumb and the last-project file together.
# A lock-busy exit does not call this.
drop_final_markers() {
  [ "$MODE" = "final" ] || return 0
  rm -f "$bc" "$VAULT_PENDING_DIR/$SID.project"
}

# settle_session_log <project> <log name>
# One log per session. Under the distill lock, before distill: create the new
# sessions directory, move the previous project's log when the project
# changed and the destination is empty, then record the project.
settle_session_log() {
  local project="$1" log_name="$2"
  local proj_file old old_log new_dir new_log
  proj_file="$VAULT_PENDING_DIR/$SID.project"
  new_dir="$VAULT_DIR/20-Projects/$project/sessions"
  mkdir -p "$new_dir" 2>/dev/null || log_error flush "cannot create sessions dir"
  old=""
  if [ -f "$proj_file" ]; then
    IFS= read -r old <"$proj_file" || old=""
  fi
  # One segment, or a ".." segment, is not a project folder to move from.
  old=$(valid_key "$old")
  if [ -n "$old" ] && [ "$old" != "$project" ]; then
    old_log="$VAULT_DIR/20-Projects/$old/sessions/$log_name"
    new_log="$new_dir/$log_name"
    if [ -f "$old_log" ] && [ ! -e "$new_log" ]; then
      mv "$old_log" "$new_log" || log_error flush "could not move session log"
    fi
  fi
  printf '%s\n' "$project" | atomic_write "$proj_file" || log_error flush "could not record project"
}

if [ ! -f "$TRANSCRIPT" ]; then
  log_error flush "transcript missing: $TRANSCRIPT"
  drop_final_markers
  exit 0
fi

if ! command -v jq >/dev/null 2>&1; then
  log_error flush "jq missing"
  exit 0
fi

# condense_transcript <src> <dest>
# User and assistant text only, tail-capped. A content array may hold a bare
# string; that string is kept. Any other non-object item is skipped. Empty
# or failed means do not distill.
condense_transcript() {
  local src="$1" dest="$2" err
  err=$(mktemp "${TMPDIR:-/tmp}/vault-condense.XXXXXX") || return 1
  if ! jq -rs '
    [ .[]
      | select(type=="object")
      | select(.type=="user" or .type=="assistant")
      | { role: (.message.role // .type),
          text: ( if   (.message.content|type)=="string" then .message.content
                  elif (.message.content|type)=="array"  then
                       ([ .message.content[]?
                          | if type == "string" then .
                            elif type == "object" and .type == "text" and (.text | type) == "string" then .text
                            else empty end
                        ] | join("\n"))
                  else "" end ) }
    ]
    | .[] | select(.text != null and (.text|length) > 0)
    | "### \(.role)\n\(.text)\n"
  ' "$src" 2>"$err" | tail -c "$VAULT_TRANSCRIPT_TAIL_BYTES" >"$dest"; then
    log_error flush "condense failed ($(tr '\n' ' ' <"$err"))"
    rm -f "$err"
    return 1
  fi
  rm -f "$err"
  if [ ! -s "$dest" ]; then
    log_error flush "condense empty; skipping"
    return 1
  fi
  return 0
}

CONDENSED=$(mktemp "${TMPDIR:-/tmp}/vault-tx.XXXXXX") || {
  log_error flush "mktemp failed"
  exit 0
}
if ! condense_transcript "$TRANSCRIPT" "$CONDENSED"; then
  drop_final_markers
  exit 0
fi
if ! scrub_file "$CONDENSED"; then
  log_error flush "scrub failed; skipping"
  exit 0
fi

attempts=$VAULT_LOCK_ONCE
if [ "$MODE" = "final" ]; then
  attempts=$VAULT_LOCK_FINAL_ATTEMPTS
fi
if ! acquire_lock distill "$attempts"; then
  log flush "distill lock busy; leaving breadcrumb"
  exit 0
fi
HELD=1

started=""
if [ -f "$bc" ]; then
  started=$(jq -r '.started_date // empty' "$bc" 2>/dev/null || true)
fi
if [ -z "$started" ]; then
  started=$(date '+%Y-%m-%d')
fi
place_session "$TRANSCRIPT" "$CWD"
project=$SESSION_PROJECT
project=$(valid_key "$project")
if [ -z "$project" ]; then
  log_error flush "unsafe project key"
  project=_local/_scratch
fi
sid8=$(sid8_of "$SID")
log_name="${started}-${sid8}.md"
log_rel="20-Projects/$project/sessions/$log_name"
settle_session_log "$project" "$log_name"

PROMPT_FILE=$(mktemp "${TMPDIR:-/tmp}/vault-prompt.XXXXXX") || {
  log_error flush "prompt temp failed"
  exit 0
}
# shellcheck disable=SC2034 # render_template reads these from the environment
{
  TPL_TRANSCRIPT=$CONDENSED
  TPL_CWD=$CWD
  TPL_PROJECT=$project
  TPL_LOG_REL=$log_rel
  TPL_DATE=$started
  TPL_SID8=$sid8
  TPL_MEMORY_MAX_BYTES=$VAULT_MEMORY_MAX_BYTES
  TPL_SCOPES=$SESSION_SCOPES
  TPL_REVIEWED=$SESSION_REVIEWED
}
if ! render_template "$VAULT_PLUGIN_ROOT/prompts/session-distill.md" "$PROMPT_FILE"; then
  clear_tpl
  exit 0
fi
clear_tpl

log flush "distilling project=$project scopes=${SESSION_SCOPES:-<none>} reviewed=${SESSION_REVIEWED:-<none>} -> $log_rel mode=$MODE"
if ! cd "$VAULT_DIR"; then
  log_error flush "cannot enter vault"
  exit 0
fi
invoke_claude "$VAULT_SESSION_MODEL" "$PROMPT_FILE" session || true
claude_rc=$CLAUDE_RC

# enforce_memory_cap: one shrink pass when MEMORY.md is over the cap.
enforce_memory_cap() {
  local mem sz target shrink
  mem="$VAULT_DIR/MEMORY.md"
  [ -f "$mem" ] || return 0
  sz=$(file_bytes "$mem")
  if [ "$sz" -le "$VAULT_MEMORY_MAX_BYTES" ]; then
    return 0
  fi
  target=$((VAULT_MEMORY_MAX_BYTES * VAULT_MEMORY_SHRINK_PERCENT / 100))
  if [ "$target" -lt 1 ]; then
    target=1
  fi
  log flush "MEMORY.md is $sz bytes; asking for a shrink to $target"
  shrink=$(mktemp "${TMPDIR:-/tmp}/vault-shrink.XXXXXX") || return 1
  cat >"$shrink" <<EOF
MEMORY.md is ${sz} bytes. Rewrite it so it is at most ${target} bytes. Merge duplicate facts and drop the oldest, least durable lines. Keep the YAML frontmatter. Edit only MEMORY.md.
EOF
  invoke_claude "$VAULT_SESSION_MODEL" "$shrink" session || true
  rm -f "$shrink"
  if [ ! -f "$mem" ]; then
    log_error flush "MEMORY.md disappeared during shrink"
    return 0
  fi
  sz=$(file_bytes "$mem")
  if [ "$sz" -gt "$VAULT_MEMORY_MAX_BYTES" ]; then
    log_error flush "MEMORY.md still over cap ($sz bytes, cap $VAULT_MEMORY_MAX_BYTES)"
  fi
  return 0
}
enforce_memory_cap || log_error flush "memory cap check failed"

# A successful periodic run moves the breadcrumb clock forward so the next
# Stop does not distill the same bytes again. A failure leaves the clock.
if [ "$MODE" = "periodic" ] && [ "$claude_rc" -eq 0 ] && [ -f "$bc" ]; then
  tx_size=0
  if [ -f "$TRANSCRIPT" ]; then
    tx_size=$(file_bytes "$TRANSCRIPT")
  fi
  now=$(date +%s)
  keep_started=$(jq -r '.started_date // empty' "$bc" 2>/dev/null || true)
  [ -n "$keep_started" ] || keep_started=$started
  if ! write_breadcrumb "$bc" "$SID" "$TRANSCRIPT" "$CWD" "$now" "$now" "$keep_started" "$tx_size"; then
    log_error flush "could not refresh breadcrumb"
  fi
fi

drop_final_markers
log flush "done mode=$MODE claude=$claude_rc"
exit 0
