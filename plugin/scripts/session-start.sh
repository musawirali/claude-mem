#!/usr/bin/env bash
# SessionStart hook. Injects vault memory, drains orphaned sessions, and,
# once the reviewer is set up, kicks a background review sync when the last
# one is stale. Always exits 0.
# Matchers (startup, resume, clear, compact) are set in hooks.json: each of
# those starts a context that no longer has the previous injection. fork is
# omitted because the forked session already carries the parent's context.

set -uo pipefail
if [ -n "${VAULT_LOGGER_ACTIVE:-}" ] || [ -n "${CLAUDE_TEAMS_TEAMMATE:-}" ]; then
  exit 0
fi

_here=$(cd "$(dirname "$0")" && pwd)
# shellcheck source-path=SCRIPTDIR
# shellcheck source=lib.sh
. "$_here/lib.sh"
# shellcheck source-path=SCRIPTDIR
# shellcheck source=place.sh
. "$_here/place.sh"

WORK=""
# shellcheck disable=SC2329
on_exit() {
  [ -n "${WORK:-}" ] && rm -rf "$WORK"
  exit 0
}
trap on_exit EXIT

emit_context() {
  local ctx="$1"
  if ! jq -n --arg ctx "$ctx" '{
    hookSpecificOutput: {
      hookEventName: "SessionStart",
      additionalContext: $ctx
    }
  }'; then
    log_error session-start "could not encode context"
    printf '%s\n' '{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":""}}'
  fi
}

if ! command -v jq >/dev/null 2>&1; then
  log_error session-start "jq missing"
  emit_context ""
  exit 0
fi

HOOK_INPUT=$(cat || true)
HOOK_SID=$(printf '%s' "$HOOK_INPUT" | jq -r '.session_id // empty' 2>/dev/null || true)
HOOK_CWD=$(printf '%s' "$HOOK_INPUT" | jq -r '.cwd // empty' 2>/dev/null || true)
if [ -z "$HOOK_CWD" ]; then
  HOOK_CWD=$PWD
fi
if [ -n "$HOOK_SID" ] && ! safe_sid "$HOOK_SID"; then
  log_error session-start "ignoring unsafe session id"
  HOOK_SID=""
fi

mkdir -p "$VAULT_PENDING_DIR" "$VAULT_STATE_DIR" 2>/dev/null || log_error session-start "cannot create state dir"

# One drain for every start. The orphans lock keeps a second start from
# flushing the same breadcrumb at the same time.
vault_spawn "$_here/orphan-drain.sh" "$HOOK_SID" || log_error session-start "could not start orphan drain"

# review_sync_due
# True when the reviewer is set up, the vault exists, and lastSyncedAt is
# missing or older than the throttle. No review-sync.json means the reviewer
# is off: return false and log nothing.
review_sync_due() {
  local last epoch now age
  [ -d "$VAULT_DIR" ] || return 1
  [ -f "$VAULT_SYNC_STATE" ] || return 1
  last=$(jq -r '.lastSyncedAt // empty' "$VAULT_SYNC_STATE" 2>/dev/null || true)
  [ -z "$last" ] && return 0
  epoch=$(iso_to_epoch "$last")
  [ -z "$epoch" ] && return 0
  now=$(date +%s)
  age=$((now - epoch))
  [ "$age" -ge "$VAULT_REVIEW_SYNC_SECONDS" ]
}

if review_sync_due; then
  log session-start "starting review sync"
  vault_spawn "$_here/review-sync.sh" || log_error session-start "could not start review sync"
fi

# cap_file <src> <dest> <max>
# Copies src, cutting the tail so dest stays within max characters, and marks the cut.
cap_file() {
  local src="$1" dest="$2" max="$3" len marker mlen keep
  len=$(file_chars "$src")
  if [ "$len" -le "$max" ]; then
    cp "$src" "$dest"
    return 0
  fi
  marker=$(printf '\n%s\n' "$VAULT_TRUNCATION_MARKER")
  mlen=$(printf '%s' "$marker" | wc -m | awk '{print $1}')
  keep=$((max - mlen))
  if [ "$keep" -le 0 ]; then
    : >"$dest"
    return 0
  fi
  head_chars "$keep" "$src" "$dest"
  printf '%s' "$marker" >>"$dest"
}

# assemble_capped <part-dir> <out> <cap>
# Concatenates parts in name order until the character cap. The first part
# that does not fit is cut, and lower parts are dropped. A marker records the cut.
assemble_capped() {
  local dir="$1" out="$2" cap="$3"
  local marker mlen remaining truncated f len sep need room keep
  : >"$out"
  marker=$(printf '\n%s\n' "$VAULT_TRUNCATION_MARKER")
  mlen=$(printf '%s' "$marker" | wc -m | awk '{print $1}')
  remaining=$cap
  truncated=0
  for f in "$dir"/*; do
    [ -f "$f" ] || continue
    [ -s "$f" ] || continue
    len=$(file_chars "$f")
    sep=0
    [ -s "$out" ] && sep=1
    need=$((len + sep))
    if [ "$need" -le "$remaining" ]; then
      [ "$sep" -eq 1 ] && printf '\n' >>"$out"
      cat "$f" >>"$out"
      remaining=$((remaining - need))
      continue
    fi
    truncated=1
    room=$remaining
    [ "$sep" -eq 1 ] && room=$((room - 1))
    keep=$((room - mlen))
    if [ "$keep" -gt 0 ]; then
      [ "$sep" -eq 1 ] && printf '\n' >>"$out"
      head_chars "$keep" "$f" "$out.part"
      cat "$out.part" >>"$out"
      rm -f "$out.part"
      printf '%s' "$marker" >>"$out"
    fi
    break
  done
  if [ "$truncated" -eq 1 ] && ! grep -F -q "$VAULT_TRUNCATION_MARKER" "$out"; then
    keep=$((cap - mlen))
    if [ "$keep" -gt 0 ] && [ -s "$out" ]; then
      head_chars "$keep" "$out" "$out.trim"
      printf '%s' "$marker" >>"$out.trim"
      mv "$out.trim" "$out"
    fi
  fi
  len=$(file_chars "$out")
  if [ "$len" -gt "$cap" ]; then
    log_error session-start "context $len characters over cap; hard cut"
    head_chars "$cap" "$out" "$out.trim"
    mv "$out.trim" "$out"
  fi
}

# frontmatter_has_scope <file> <scope>
# True when the note's one-line scopes array contains that exact element.
# Spaces around an item are trimmed; spaces inside an item stay.
# apps/web does not match apps/web-admin. Missing scopes, or [], does not.
frontmatter_has_scope() {
  local file="$1" want="$2" line item old_ifs noglob
  line=$(awk '
    BEGIN { n = 0 }
    /^---[ \t]*$/ {
      n++
      if (n == 2) exit
      next
    }
    n == 1 && /^scopes:[ \t]*/ {
      sub(/^scopes:[ \t]*/, "")
      print
      exit
    }
  ' "$file" 2>/dev/null || true)
  [ -n "$line" ] || return 1
  line=$(printf '%s' "$line" | tr -d '[]')
  line=$(printf '%s' "$line" | tr -d '"')
  line=$(printf '%s' "$line" | tr -d "'")
  [ -n "$(trim_space "$line")" ] || return 1
  old_ifs=$IFS
  noglob=0
  case $- in
    *f*) ;;
    *) set -f
      noglob=1
      ;;
  esac
  IFS=,
  # shellcheck disable=SC2086 # split on comma only; noglob is set
  set -- $line
  IFS=$old_ifs
  [ "$noglob" -eq 1 ] && set +f
  for item in "$@"; do
    item=$(trim_space "$item")
    [ "$item" = "$want" ] && return 0
  done
  return 1
}

# list_sessions <dir> <out> [scope]
# Two newest session logs. Conflict copies ("name 2.md") are ignored, then
# only the newest 50 remaining logs are read. When scope is set, keep logs
# whose scopes list contains that exact scope. When none of those 50 do,
# fall back to the two newest of the 50. One match is not padded.
list_sessions() {
  local dir="$1" out="$2" scope="${3:-}" tmp cand f base n had matched
  : >"$out"
  [ -d "$dir" ] || return 0
  had=0
  shopt -q nullglob || had=1
  shopt -s nullglob
  set -- "$dir"/*.md
  [ "$had" -eq 1 ] && shopt -u nullglob
  [ $# -eq 0 ] && return 0
  tmp=$(mktemp "${TMPDIR:-/tmp}/vault-sessions.XXXXXX") || return 0
  cand=$(mktemp "${TMPDIR:-/tmp}/vault-sessions.XXXXXX") || {
    rm -f "$tmp"
    return 0
  }
  # shellcheck disable=SC2012
  # mtime order, bash 3.2 has no mapfile and find has no portable time sort.
  ls -1t "$@" >"$tmp" 2>/dev/null || true
  n=0
  while IFS= read -r f; do
    [ -f "$f" ] || continue
    base=$(basename "$f")
    case "$base" in
      *' '[0-9].md) continue ;;
    esac
    printf '%s\n' "$f" >>"$cand"
    n=$((n + 1))
    [ "$n" -ge 50 ] && break
  done <"$tmp"
  rm -f "$tmp"
  if [ -n "$scope" ]; then
    n=0
    matched=0
    while IFS= read -r f; do
      [ -f "$f" ] || continue
      if frontmatter_has_scope "$f" "$scope"; then
        printf '%s\n' "$f" >>"$out"
        n=$((n + 1))
        matched=1
        [ "$n" -ge 2 ] && break
      fi
    done <"$cand"
    if [ "$matched" -eq 1 ]; then
      rm -f "$cand"
      return 0
    fi
    : >"$out"
  fi
  n=0
  while IFS= read -r f; do
    [ -f "$f" ] || continue
    printf '%s\n' "$f" >>"$out"
    n=$((n + 1))
    [ "$n" -ge 2 ] && break
  done <"$cand"
  rm -f "$cand"
}

PART_N=0
PART_DIR=""
stage() {
  local src="$1"
  [ -s "$src" ] || return 0
  PART_N=$((PART_N + 1))
  cp "$src" "$PART_DIR/$(printf '%02d' "$PART_N")"
}

build_context() {
  local project work preamble memory readme sessions sess body capped
  local scope heading sess_dir note
  WORK=$(mktemp -d "${TMPDIR:-/tmp}/vault-inject.XXXXXX") || return 1
  work=$WORK
  PART_DIR=$work/parts
  mkdir -p "$PART_DIR" || return 1
  PART_N=0
  project=$(repo_key_for "$HOOK_CWD")
  project=$(valid_key "$project")
  if [ -z "$project" ]; then
    project=_local/_scratch
  fi
  scope=$(scope_for_dir "$HOOK_CWD" 2>/dev/null || true)
  scope=$(clean_scope "$scope")

  if recent_errors; then
    printf '%s\n' "Vault log has errors from the last 24 hours. Read ${VAULT_LOG_FILE} before you trust this memory." \
      >"$work/warn"
    stage "$work/warn"
  fi

  preamble=$work/preamble
  # shellcheck disable=SC2034
  TPL_VAULT_DIR=$VAULT_DIR
  if render_template "$VAULT_PLUGIN_ROOT/prompts/session-start-preamble.md" "$preamble"; then
    stage "$preamble"
  else
    log_error session-start "preamble missing"
  fi
  clear_tpl

  memory="$VAULT_DIR/MEMORY.md"
  if [ -f "$memory" ]; then
    {
      printf '%s\n\n' "## Accumulated memory"
      cat "$memory"
    } >"$work/memory"
    stage "$work/memory"
  fi

  heading="## Current project: $project"
  readme="$VAULT_DIR/20-Projects/$project/README.md"
  sess_dir="$VAULT_DIR/20-Projects/$project/sessions"
  if [ -n "$scope" ]; then
    note="$VAULT_DIR/20-Projects/$project/scopes/$scope/README.md"
    if [ -f "$note" ]; then
      heading="## Current project: $project ($scope)"
      readme=$note
    fi
  fi
  if [ -f "$readme" ]; then
    cap_file "$readme" "$work/readme-body" "$VAULT_INJECT_README_CHARS"
    {
      printf '%s\n\n' "$heading"
      cat "$work/readme-body"
    } >"$work/readme"
    stage "$work/readme"
  fi

  sessions=$work/session-list
  if [ -n "$scope" ]; then
    list_sessions "$sess_dir" "$sessions" "$scope"
  else
    list_sessions "$sess_dir" "$sessions"
  fi
  while IFS= read -r sess; do
    [ -n "$sess" ] || continue
    [ -f "$sess" ] || continue
    body=$work/body
    capped=$work/capped
    cp "$sess" "$body"
    cap_file "$body" "$capped" "$VAULT_INJECT_LOG_CHARS"
    {
      printf '%s\n\n' "## Recent session: $(basename "$sess")"
      cat "$capped"
    } >"$work/one-session"
    stage "$work/one-session"
  done <"$sessions"

  assemble_capped "$PART_DIR" "$work/out" "$VAULT_INJECT_MAX_CHARS"
  if command -v iconv >/dev/null 2>&1; then
    if iconv -c -f UTF-8 -t UTF-8 "$work/out" >"$work/clean"; then
      mv "$work/clean" "$work/out"
    fi
  fi
  CTX=$(cat "$work/out")
  return 0
}

CTX=""
if ! build_context; then
  log_error session-start "context build failed"
  CTX=""
fi
emit_context "$CTX"
exit 0
