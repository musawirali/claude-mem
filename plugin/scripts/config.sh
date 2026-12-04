#!/usr/bin/env bash
# Read and write $VAULT_STATE_DIR/config.json (CONTRACTS §1a).
# Prints one JSON object. Exit 0 on success, 2 on bad input, 5 on a write failure.

set -uo pipefail

_here=$(cd "$(dirname "$0")" && pwd)

# The caller's values. lib.sh replaces VAULT_DIR and VAULT_GITHUB_ORG with the
# resolved settings, and a later set must know which of those came from env.
_user_vault_dir=${VAULT_DIR:-}
_user_org_set=0
if [ "${VAULT_GITHUB_ORG+x}" = x ]; then
  _user_org_set=1
fi

# shellcheck source-path=SCRIPTDIR
# shellcheck source=lib.sh
. "$_here/lib.sh"

# fail <code> <message...>
# Logs the message and exits. Stdout stays free for the JSON result.
fail() {
  local code="$1"
  shift
  log_error config "$*"
  printf '%s\n' "$*" >&2
  exit "$code"
}

# print_settings
# The settings in effect, as one JSON object.
print_settings() {
  jq -nc \
    --arg vault_dir "$VAULT_DIR" \
    --arg github_org "$VAULT_GITHUB_ORG" \
    --arg state_dir "$VAULT_STATE_DIR" \
    --arg config_file "$VAULT_STATE_DIR/config.json" \
    '{vault_dir:$vault_dir, github_org:$github_org, state_dir:$state_dir, config_file:$config_file}'
}

# valid_github_org <org>
# True when org matches the GitHub owner rule in CONTRACTS §1.
valid_github_org() {
  local org="$1" n
  case "$org" in
    [0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz]*) ;;
    *) return 1 ;;
  esac
  case "$org" in
    *[!0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-]*) return 1 ;;
  esac
  n=${#org}
  [ "$n" -ge 1 ] && [ "$n" -le 39 ]
}

# write_config_key <key> <value>
# Merges one string into config.json and keeps every other key.
# Refuses a file that is not a JSON object. The write is a temp file
# in the same directory, checked, then renamed.
write_config_key() {
  local key="$1" value="$2" file dir tmp
  file="$VAULT_STATE_DIR/config.json"
  dir=$(dirname "$file")
  mkdir -p "$dir" || fail 5 "could not create $dir"
  if [ -e "$file" ] || [ -L "$file" ]; then
    if ! json_object_file "$file"; then
      fail 2 "not a JSON object: $file"
    fi
  fi
  tmp=$(mktemp "$dir/.tmp.XXXXXX") || fail 5 "could not write $file"
  if [ -e "$file" ]; then
    if ! jq --arg key "$key" --arg value "$value" '.[$key] = $value' "$file" >"$tmp"; then
      rm -f "$tmp"
      fail 5 "could not write $file"
    fi
  elif ! jq -n --arg key "$key" --arg value "$value" '{($key): $value}' >"$tmp"; then
    rm -f "$tmp"
    fail 5 "could not write $file"
  fi
  if ! json_object_file "$tmp"; then
    rm -f "$tmp"
    fail 5 "refusing to replace $file"
  fi
  if ! mv "$tmp" "$file"; then
    rm -f "$tmp"
    fail 5 "could not replace $file"
  fi
}

# set_vault_dir <path>
# Saves the expanded absolute path, then prints the settings in effect.
set_vault_dir() {
  local norm rc
  norm=$(normalize_user_path "$1")
  rc=$?
  [ "$rc" -eq 0 ] || fail 2 "bad vault path"
  write_config_key vault_dir "$norm"
  if [ -z "$_user_vault_dir" ]; then
    VAULT_DIR=$norm
  fi
  print_settings
}

# set_github_org <org>
# Saves the org. "*" saves an empty org. Anything else must be a GitHub owner.
set_github_org() {
  local org="$1"
  if [ "$org" = "*" ]; then
    org=
  elif ! valid_github_org "$org"; then
    fail 2 "invalid github org"
  fi
  write_config_key github_org "$org"
  if [ "$_user_org_set" -eq 0 ]; then
    VAULT_GITHUB_ORG=$org
  fi
  print_settings
}

if [ "$#" -eq 0 ]; then
  print_settings
  exit 0
fi

if [ "$1" != "set" ] || [ "$#" -lt 2 ]; then
  fail 2 "usage: config.sh [set vault_dir <path> | set github_org <org>]"
fi

case "$2" in
  vault_dir)
    [ "$#" -eq 3 ] || fail 2 "usage: config.sh set vault_dir <path>"
    set_vault_dir "$3"
    ;;
  github_org)
    [ "$#" -eq 3 ] || fail 2 "usage: config.sh set github_org <org>"
    set_github_org "$3"
    ;;
  *)
    fail 2 "usage: config.sh set vault_dir <path> | set github_org <org>"
    ;;
esac
