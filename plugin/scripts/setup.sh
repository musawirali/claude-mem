#!/usr/bin/env bash
# Vault setup (CONTRACTS §1a). check, vault, allow, old-hooks, old-skills.
# Prints one JSON object. Exit 0 on success, 2 on bad input, 5 on a write failure.

set -uo pipefail

_here=$(cd "$(dirname "$0")" && pwd)
# shellcheck source-path=SCRIPTDIR
# shellcheck source=lib.sh
. "$_here/lib.sh"

# fail <code> <message...>
# Logs the message and exits. Stdout stays free for the JSON result.
fail() {
  local code="$1"
  shift
  log_error setup "$*"
  printf '%s\n' "$*" >&2
  exit "$code"
}

SETTINGS=${HOME%/}/.claude/settings.json
TEMPLATE=$(cd "$_here/../vault-template" && pwd) || fail 5 "vault template missing"
SKILLS_DIR=$(cd "$_here/../skills" && pwd) || fail 5 "skills dir missing"
WORK=$(mktemp -d "${TMPDIR:-/tmp}/vault-setup.XXXXXX") || fail 5 "could not create a temp dir"
trap 'rm -rf "$WORK"' EXIT

# shellcheck source-path=SCRIPTDIR
# shellcheck source=setup-vault.sh
. "$_here/setup-vault.sh"
# shellcheck source-path=SCRIPTDIR
# shellcheck source=setup-settings.sh
. "$_here/setup-settings.sh"
# shellcheck source-path=SCRIPTDIR
# shellcheck source=setup-skills.sh
. "$_here/setup-skills.sh"

# cmd_check [path]
# Prints the check object and changes nothing.
cmd_check() {
  [ "$#" -le 1 ] || fail 2 "usage: setup.sh check [path]"
  if [ "$#" -eq 1 ]; then
    resolve_vault "$1"
  else
    resolve_vault
  fi
  reject_bad_vault "$_vault"
  print_check
}

# cmd_vault <path>
# Creates the folder, copies missing template files, and saves vault_dir.
cmd_vault() {
  local rc
  [ "$#" -eq 1 ] || fail 2 "usage: setup.sh vault <path>"
  resolve_vault "$1"
  reject_bad_vault "$_vault"
  if [ -e "$VAULT_STATE_DIR/config.json" ] || [ -L "$VAULT_STATE_DIR/config.json" ]; then
    if [ "${_vault_config_bad:-0}" = 1 ]; then
      fail 2 "not a JSON object: $VAULT_STATE_DIR/config.json"
    fi
  fi
  settings_present || true
  mkdir -p "$_vault" || fail 5 "could not create $_vault"
  copy_missing "$_vault" "$WORK/added.txt"
  bash "$_here/config.sh" set vault_dir "$_vault" >/dev/null
  rc=$?
  [ "$rc" -eq 0 ] || exit "$rc"
  _source=argument
  print_check "$WORK/added.txt"
}

# cmd_allow <vault|code>
# Adds permission rules for the saved vault, or for the code cache.
cmd_allow() {
  local which="${1:-}" rules added backup
  if [ "$#" -ne 1 ]; then
    fail 2 "usage: setup.sh allow vault|code"
  fi
  case "$which" in
    vault|code) ;;
    *) fail 2 "usage: setup.sh allow vault|code" ;;
  esac
  allow_targets "$which"
  rules=$(json_lines "$WORK/rules")
  if settings_present; then
    permissions_ok
    added=$(fresh_allow "$rules")
    if [ "$added" = "[]" ]; then
      jq -nc '{added:[], backup:null}'
      return 0
    fi
    merge_allow "$rules"
    backup=$(commit_settings) || exit $?
    jq -nc --argjson added "$added" --arg backup "$backup" '{added:$added, backup:$backup}'
    return 0
  fi
  jq -n --argjson allow "$rules" '{permissions:{allow:$allow}}' >"$WORK/new.json"
  write_settings_file "$WORK/new.json"
  jq -nc --argjson added "$rules" '{added:$added, backup:null}'
}

# cmd_old_hooks remove
# Deletes every hook list_old_hooks would report. Empty groups and events go too.
cmd_old_hooks() {
  local removed backup
  if [ "${1:-}" != "remove" ] || [ "$#" -ne 1 ]; then
    fail 2 "usage: setup.sh old-hooks remove"
  fi
  if [ ! -e "$SETTINGS" ] && [ ! -L "$SETTINGS" ]; then
    jq -nc '{removed:[], backup:null}'
    return 0
  fi
  list_old_hooks >"$WORK/hooks.json" || fail 5 "could not read $SETTINGS"
  removed=$(cat "$WORK/hooks.json")
  if [ "$removed" = "[]" ]; then
    jq -nc '{removed:[], backup:null}'
    return 0
  fi
  strip_old_hooks
  backup=$(commit_settings) || exit $?
  jq -nc --argjson removed "$removed" --arg backup "$backup" '{removed:$removed, backup:$backup}'
}

# cmd_old_skills move
# Moves each old skill or command under $VAULT_STATE_DIR/old-skills/<stamp>/.
cmd_old_skills() {
  local root from moved
  if [ "${1:-}" != "move" ] || [ "$#" -ne 1 ]; then
    fail 2 "usage: setup.sh old-skills move"
  fi
  list_old_skills >"$WORK/skills.txt"
  if [ ! -s "$WORK/skills.txt" ]; then
    jq -nc '{moved:[]}'
    return 0
  fi
  root=$(old_skills_root)
  : >"$WORK/moved.tsv"
  while IFS= read -r from; do
    [ -n "$from" ] || continue
    move_old_skill "$root" "$from"
  done <"$WORK/skills.txt"
  moved=$(jq -Rsc 'split("\n") | map(select(length > 0) | split("\t") | {from:.[0], to:.[1]})' "$WORK/moved.tsv")
  jq -nc --argjson moved "$moved" '{moved:$moved}'
}

cmd=${1:-}
if [ "$#" -gt 0 ]; then
  shift
fi
case "$cmd" in
  check) cmd_check "$@" ;;
  vault) cmd_vault "$@" ;;
  allow) cmd_allow "$@" ;;
  old-hooks) cmd_old_hooks "$@" ;;
  old-skills) cmd_old_skills "$@" ;;
  *) fail 2 "usage: setup.sh check|vault|allow|old-hooks|old-skills" ;;
esac
