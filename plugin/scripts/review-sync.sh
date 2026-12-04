#!/usr/bin/env bash
# review-sync.sh [--days N | --pr <owner/repo#n>] [--foreground]
# Harvests review notes, then classifies changed PRs into the review lens.
# Pipeline (CONTRACTS §2d and §7): sync, write the changed list, then rounds of
# lens prepare (same changed file; at most one batch per repo) → distill lock,
# classifier, release, lens apply. Rounds stop when prepare returns no batches.
# A failed batch still lets the rest of that round run, then the sync stops.
# --days N (N may be 0) is the setup import: the harvester is called with
# --days N, and the round cap is VAULT_LENS_IMPORT_MAX_ROUNDS. --pr records one
# posted review at once: the ref is passed as a single argument to
# `sync --pr`, and the cap stays VAULT_LENS_MAX_ROUNDS. --days and --pr together
# are rejected. With neither (the background SessionStart sync) the cap is also
# VAULT_LENS_MAX_ROUNDS. The cap is checked after prepare, and it is an error
# only when that prepare still returned batches. Batch files from that prepare
# stay for the next run. Background always exits 0 once arguments are valid.
# --foreground passes the exit code through. Bad arguments exit 2 either way.
# The review-sync lock stops two sessions from syncing at once.

set -uo pipefail

_here=$(cd "$(dirname "$0")" && pwd)
# shellcheck source-path=SCRIPTDIR
# shellcheck source=lib.sh
. "$_here/lib.sh"

FOREGROUND=0
DAYS=""
PR=""
BAD=0
HELD_SYNC=0
HELD_DISTILL=0

# on_exit
# Releases locks this process still holds. The EXIT trap calls it.
# shellcheck disable=SC2329
on_exit() {
  if [ "$HELD_DISTILL" -eq 1 ]; then
    release_lock distill || true
    HELD_DISTILL=0
  fi
  if [ "$HELD_SYNC" -eq 1 ]; then
    release_lock review-sync || true
    HELD_SYNC=0
  fi
}
trap on_exit EXIT

# valid_pr_ref <ref>
# True for owner/repo#n. Each name is one path segment of letters, digits,
# dot, underscore, or hyphen, and not "." or "..". The number is a positive
# integer with no leading zero. Shell metacharacters do not match.
valid_pr_ref() {
  local ref="$1" owner rest repo num
  case "$ref" in
    ''|*'/'*'/'*) return 1 ;;
  esac
  owner=${ref%%/*}
  rest=${ref#*/}
  repo=${rest%%#*}
  num=${rest#*#}
  [ "$owner/$repo#$num" = "$ref" ] || return 1
  case "$owner" in
    ''|.|..|*[!A-Za-z0-9._-]*) return 1 ;;
  esac
  case "$repo" in
    ''|.|..|*[!A-Za-z0-9._-]*) return 1 ;;
  esac
  case "$num" in
    ''|*[!0-9]*|0*) return 1 ;;
  esac
  return 0
}

# finish <code>
# Background callers always look successful. Foreground keeps the code.
finish() {
  local code="$1"
  if [ "$FOREGROUND" -ne 1 ]; then
    code=0
  fi
  exit "$code"
}

while [ $# -gt 0 ]; do
  case "$1" in
    --foreground)
      FOREGROUND=1
      shift
      ;;
    --days)
      shift
      if [ $# -eq 0 ] || [ -z "$1" ]; then
        BAD=1
        break
      fi
      DAYS=$1
      shift
      ;;
    --pr)
      shift
      if [ $# -eq 0 ] || [ -z "$1" ]; then
        BAD=1
        break
      fi
      PR=$1
      shift
      ;;
    *)
      BAD=1
      shift
      ;;
  esac
done
case "$DAYS" in
  ''|*[!0-9]*)
    [ -n "$DAYS" ] && BAD=1
    ;;
esac
if [ -n "$DAYS" ] && [ -n "$PR" ]; then
  BAD=1
fi
if [ -n "$PR" ] && ! valid_pr_ref "$PR"; then
  BAD=1
fi
if [ "$BAD" -eq 1 ]; then
  log_error review-sync "bad arguments"
  exit 2
fi

if [ ! -d "$VAULT_DIR" ]; then
  log_error review-sync "vault missing: $VAULT_DIR"
  finish 1
fi

attempts=$VAULT_LOCK_ONCE
if [ "$FOREGROUND" -eq 1 ]; then
  attempts=$VAULT_LOCK_FINAL_ATTEMPTS
fi
if ! acquire_lock review-sync "$attempts"; then
  log review-sync "lock busy; skip"
  if [ "$FOREGROUND" -eq 1 ]; then
    finish 1
  fi
  finish 0
fi
HELD_SYNC=1

# run_harvest <stdout> <stderr> [args...]
# Runs the bundled harvester. Stdout is the JSON result. Stderr is logged.
run_harvest() {
  local out="$1" err="$2"
  shift 2
  : >"$out"
  : >"$err"
  if [ ! -f "$VAULT_PLUGIN_ROOT/dist/harvest.mjs" ]; then
    log_error review-sync "harvest missing: $VAULT_PLUGIN_ROOT/dist/harvest.mjs"
    return 127
  fi
  if ! command -v node >/dev/null 2>&1; then
    log_error review-sync "node missing"
    return 127
  fi
  if ! node_ok; then
    log_error review-sync "node must be 22.19 or newer"
    return 127
  fi
  # Subcommand words first, then flags: sync --days N --vault …
  node "$VAULT_PLUGIN_ROOT/dist/harvest.mjs" "$@" --vault "$VAULT_DIR" --state "$VAULT_STATE_DIR" --org "$VAULT_GITHUB_ORG" >"$out" 2>"$err"
  return $?
}

# log_err_file <path>
# Copies the harvester's stderr into the vault log.
log_err_file() {
  local err="$1" line
  [ -s "$err" ] || return 0
  while IFS= read -r line; do
    log review-sync "$line"
  done <"$err"
}

sync_out=$(mktemp "${TMPDIR:-/tmp}/vault-sync.XXXXXX") || finish 1
sync_err=$(mktemp "${TMPDIR:-/tmp}/vault-sync-err.XXXXXX") || finish 1
# -n is true for 0, so --days 0 is passed through. The harvester treats it as
# "start from now".
if [ -n "$DAYS" ]; then
  run_harvest "$sync_out" "$sync_err" sync --days "$DAYS"
elif [ -n "$PR" ]; then
  run_harvest "$sync_out" "$sync_err" sync --pr "$PR"
else
  run_harvest "$sync_out" "$sync_err" sync
fi
sync_rc=$?
log_err_file "$sync_err"
if [ "$sync_rc" -ne 0 ]; then
  log_error review-sync "sync exit $sync_rc"
  rm -f "$sync_out" "$sync_err"
  finish "$sync_rc"
fi
if ! jq -e . "$sync_out" >/dev/null 2>&1; then
  log_error review-sync "sync stdout is not JSON"
  rm -f "$sync_out" "$sync_err"
  finish 4
fi

mkdir -p "$VAULT_LENS_DIR" 2>/dev/null || {
  log_error review-sync "cannot create lens dir"
  finish 5
}
changed_file="$VAULT_LENS_DIR/changed.$$"
if ! jq -r '.changed // [] | .[]' "$sync_out" >"$changed_file"; then
  log_error review-sync "cannot read changed list"
  finish 4
fi
scanned=$(jq -r '.scanned // 0' "$sync_out" 2>/dev/null || echo 0)
changed_n=$(jq -r '.changed // [] | length' "$sync_out" 2>/dev/null || echo 0)
rm -f "$sync_out" "$sync_err"

applied=0
rounds=0
failed=0
round_cap=$VAULT_LENS_MAX_ROUNDS
if [ -n "$DAYS" ]; then
  round_cap=$VAULT_LENS_IMPORT_MAX_ROUNDS
fi
while true; do
  prep_out=$(mktemp "${TMPDIR:-/tmp}/vault-prep.XXXXXX") || finish 1
  prep_err=$(mktemp "${TMPDIR:-/tmp}/vault-prep-err.XXXXXX") || finish 1
  run_harvest "$prep_out" "$prep_err" lens prepare --changed "$changed_file"
  prep_rc=$?
  log_err_file "$prep_err"
  if [ "$prep_rc" -ne 0 ]; then
    log_error review-sync "lens prepare exit $prep_rc"
    rm -f "$prep_out" "$prep_err" "$changed_file"
    finish "$prep_rc"
  fi
  if ! jq -e '.batches' "$prep_out" >/dev/null 2>&1; then
    log_error review-sync "lens prepare stdout is not JSON"
    rm -f "$prep_out" "$prep_err" "$changed_file"
    finish 4
  fi
  batch_n=$(jq -r '.batches | length' "$prep_out" 2>/dev/null || echo 0)
  rm -f "$prep_err"
  if [ "$batch_n" -eq 0 ]; then
    rm -f "$prep_out"
    break
  fi
  # Cap after prepare. An empty list at the cap is a normal finish, handled
  # above. Batches still owed are left on disk for the next run.
  if [ "$rounds" -ge "$round_cap" ]; then
    log_error review-sync "lens round cap ${round_cap} reached"
    rm -f "$prep_out"
    failed=1
    break
  fi
  rounds=$((rounds + 1))
  this_failed=0
  i=0
  while [ "$i" -lt "$batch_n" ]; do
    repo=$(jq -r ".batches[$i].repo // empty" "$prep_out")
    in_file=$(jq -r ".batches[$i].in // empty" "$prep_out")
    out_file=$(jq -r ".batches[$i].out // empty" "$prep_out")
    i=$((i + 1))
    if [ -z "$repo" ] || [ -z "$in_file" ] || [ -z "$out_file" ]; then
      log_error review-sync "batch missing repo or paths"
      this_failed=1
      continue
    fi
    if ! acquire_lock distill "$VAULT_LOCK_FINAL_ATTEMPTS"; then
      log_error review-sync "distill lock busy for $repo"
      this_failed=1
      continue
    fi
    HELD_DISTILL=1
    promptf=$(mktemp "${TMPDIR:-/tmp}/vault-lens-prompt.XXXXXX") || {
      release_lock distill || true
      HELD_DISTILL=0
      this_failed=1
      continue
    }
    # shellcheck disable=SC2034
    TPL_DATE=$(date '+%Y-%m-%d')
    if ! render_template "$VAULT_PLUGIN_ROOT/prompts/lens-distill.md" "$promptf"; then
      clear_tpl
      rm -f "$promptf"
      release_lock distill || true
      HELD_DISTILL=0
      this_failed=1
      continue
    fi
    clear_tpl
    {
      cat "$promptf"
      printf '\n<batch-input>\n'
      cat "$in_file"
      printf '\n</batch-input>\n'
    } >"$promptf.full" || {
      rm -f "$promptf" "$promptf.full"
      release_lock distill || true
      HELD_DISTILL=0
      this_failed=1
      continue
    }
    (
      cd "$VAULT_LENS_DIR" || exit 97
      invoke_claude "$VAULT_LENS_MODEL" "$promptf.full" lens "$out_file"
      exit $?
    )
    crc=$?
    rm -f "$promptf" "$promptf.full"
    release_lock distill || true
    HELD_DISTILL=0
    if [ "$crc" -ne 0 ]; then
      log_error review-sync "classifier exit $crc for $repo"
      rm -f "$out_file"
      this_failed=1
      continue
    fi
    apply_out=$(mktemp "${TMPDIR:-/tmp}/vault-apply.XXXXXX") || {
      this_failed=1
      continue
    }
    apply_err=$(mktemp "${TMPDIR:-/tmp}/vault-apply-err.XXXXXX") || {
      rm -f "$apply_out"
      this_failed=1
      continue
    }
    run_harvest "$apply_out" "$apply_err" lens apply --batch "$in_file"
    apply_rc=$?
    log_err_file "$apply_err"
    rm -f "$apply_out" "$apply_err"
    if [ "$apply_rc" -ne 0 ]; then
      log_error review-sync "lens apply exit $apply_rc for $repo"
      this_failed=1
      continue
    fi
    applied=$((applied + 1))
  done
  rm -f "$prep_out"
  if [ "$this_failed" -ne 0 ]; then
    failed=1
    break
  fi
done
rm -f "$changed_file"

if [ "$FOREGROUND" -eq 1 ]; then
  printf 'vault-review-sync: scanned=%s changed=%s applied=%s rounds=%s\n' \
    "$scanned" "$changed_n" "$applied" "$rounds"
fi

if [ "$failed" -ne 0 ]; then
  finish 1
fi
finish 0
