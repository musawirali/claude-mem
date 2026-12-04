# settings.json: old hooks, permission rules, backup, and commit.
# Sourced by setup.sh.

# shellcheck shell=bash

if [ "${_vault_lib_loaded:-0}" != 1 ]; then
  # shellcheck source-path=SCRIPTDIR
  # shellcheck source=lib.sh
  . "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
fi

# shellcheck disable=SC2016
is_old_def='def is_old:
  type == "object"
  and .type == "command"
  and ((.command | type) == "string")
  and (.command | test("vault-[A-Za-z0-9_-]*\\.sh"));
'

# json_lines <file>
# A JSON array of the file's non-empty lines, in order.
json_lines() {
  if [ ! -s "$1" ]; then
    printf '%s\n' '[]'
    return 0
  fi
  jq -Rsc 'split("\n") | map(select(length > 0))' "$1"
}

# list_old_hooks
# JSON array of command hooks whose command matches vault-*.sh.
# A missing settings file prints []. Exits 2 when the file is not an object.
list_old_hooks() {
  if [ ! -e "$SETTINGS" ] && [ ! -L "$SETTINGS" ]; then
    printf '%s\n' '[]'
    return 0
  fi
  if ! json_object_file "$SETTINGS"; then
    fail 2 "not a JSON object: $SETTINGS"
  fi
  # shellcheck disable=SC2016
  jq -c "${is_old_def}"'
    [
      (.hooks // empty | objects | to_entries[]) as $ev
      | ($ev.value | arrays[]) as $item
      | if ($item | type) == "object" and (($item.hooks | type) == "array") then
          $item.hooks[] | select(is_old) | {event:$ev.key, command:.command}
        elif ($item | is_old) then
          {event:$ev.key, command:$item.command}
        else empty end
    ]
  ' "$SETTINGS"
}

# home_relative <path> <home>
# Prints ~ or ~/rest when path is home or inside it. Returns 1 otherwise.
home_relative() {
  local path="$1" home="$2" rest
  case "$path" in
    "$home"|"$home"/*)
      rest=${path#"$home"}
      rest=${rest#/}
      if [ -z "$rest" ]; then
        printf '%s\n' '~'
      else
        # shellcheck disable=SC2088
        printf '%s\n' "~/$rest"
      fi
      return 0
      ;;
  esac
  return 1
}

# permission_root <path>
# ~/rest when the path is inside home, else one extra slash plus the absolute
# path (Claude Code's // form). The path is compared as given, first to home,
# then to the physical home. Symlinks inside the path are left for the caller.
permission_root() {
  local path home hphys root
  path=$(strip_trail "$1")
  home=$(strip_trail "${HOME%/}")
  if root=$(home_relative "$path" "$home"); then
    printf '%s\n' "$root"
    return 0
  fi
  hphys=$(physical_home)
  if root=$(home_relative "$path" "$hphys"); then
    printf '%s\n' "$root"
    return 0
  fi
  printf '%s\n' "/$path"
}

# append_rules <vault|code> <path>
# Appends Read (and Edit, for vault) for path, skipping a root already recorded.
append_rules() {
  local kind="$1" path="$2" root
  root=$(permission_root "$path")
  if [ -s "$WORK/roots" ] && grep -F -x -q -- "$root" "$WORK/roots"; then
    return 0
  fi
  printf '%s\n' "$root" >>"$WORK/roots"
  printf '%s\n' "Read(${root}/**)" >>"$WORK/rules"
  if [ "$kind" = "vault" ]; then
    printf '%s\n' "Edit(${root}/**)" >>"$WORK/rules"
  fi
}

# settings_present
# Returns 0 when settings.json is a JSON object, 1 when it is absent.
# Exits 2 when the file exists and is not a JSON object.
settings_present() {
  if [ ! -e "$SETTINGS" ] && [ ! -L "$SETTINGS" ]; then
    return 1
  fi
  if ! json_object_file "$SETTINGS"; then
    fail 2 "not a JSON object: $SETTINGS"
  fi
  return 0
}

# permissions_ok
# Exits 2 when permissions or permissions.allow has the wrong JSON type.
permissions_ok() {
  if ! jq -e '(.permissions == null) or ((.permissions | type) == "object")' "$SETTINGS" >/dev/null 2>&1; then
    fail 2 "permissions is not an object: $SETTINGS"
  fi
  if ! jq -e '(.permissions == null) or (.permissions.allow == null) or ((.permissions.allow | type) == "array")' \
    "$SETTINGS" >/dev/null 2>&1; then
    fail 2 "permissions.allow is not an array: $SETTINGS"
  fi
}

# backup_settings
# Copies settings.json to a timestamped file beside it. Prints that path.
backup_settings() {
  local stamp dest n
  stamp=$(date '+%Y%m%d-%H%M%S')
  dest="${SETTINGS}.vault-backup-${stamp}"
  n=2
  while [ -e "$dest" ]; do
    dest="${SETTINGS}.vault-backup-${stamp}-${n}"
    n=$((n + 1))
  done
  cp "$SETTINGS" "$dest" || fail 5 "could not back up $SETTINGS"
  printf '%s\n' "$dest"
}

# settings_target
# The file a settings write replaces. A symlink to a regular file is followed
# once, so the link itself stays. Anything else is $SETTINGS as given.
settings_target() {
  local link
  if [ ! -L "$SETTINGS" ]; then
    printf '%s\n' "$SETTINGS"
    return 0
  fi
  link=$(readlink "$SETTINGS" 2>/dev/null || true)
  if [ -z "$link" ]; then
    printf '%s\n' "$SETTINGS"
    return 0
  fi
  case "$link" in
    /*) ;;
    *) link="$(dirname "$SETTINGS")/$link" ;;
  esac
  if [ -L "$link" ] || [ ! -f "$link" ]; then
    printf '%s\n' "$SETTINGS"
    return 0
  fi
  printf '%s\n' "$link"
}

# write_settings_file <src>
# Replaces settings.json with src after checking src is one JSON object.
# A symlink to a regular file is updated at its target.
write_settings_file() {
  local src="$1" dest
  if ! json_object_file "$src"; then
    fail 5 "refusing to write $SETTINGS"
  fi
  dest=$(settings_target)
  atomic_write "$dest" <"$src" || fail 5 "could not replace $SETTINGS"
}

# allow_targets <vault|code>
# Writes Read (and Edit, for vault) lines for the saved vault or the code cache.
# Adds the physical path only when it differs from the path as given.
allow_targets() {
  local which="$1" given phys
  if [ "$which" = "vault" ]; then
    resolve_vault
    # _vault is set by resolve_vault in setup-vault.sh
    # shellcheck disable=SC2154
    reject_bad_vault "$_vault"
    given=$_vault
  else
    given=$(normalize_user_path "$VAULT_STATE_DIR/code") || fail 2 "bad code path"
  fi
  given=$(strip_trail "$given")
  phys=$(strip_trail "$(resolve_existing "$given")")
  : >"$WORK/rules"
  : >"$WORK/roots"
  append_rules "$which" "$given"
  if [ "$phys" != "$given" ]; then
    append_rules "$which" "$phys"
  fi
}

# fresh_allow <rules-json>
# Prints the rules that are not already in permissions.allow.
fresh_allow() {
  # shellcheck disable=SC2016
  jq -c --argjson add "$1" '
    ((.permissions.allow // [])) as $cur
    | [$add[] | select(. as $r | ($cur | index($r)) | not)]
  ' "$SETTINGS"
}

# merge_allow <rules-json>
# Writes settings with those rules appended, skipping ones already present.
merge_allow() {
  # shellcheck disable=SC2016
  jq --argjson add "$1" '
    .permissions = (
      (.permissions // {})
      | .allow = (
          (.allow // []) as $cur
          | $cur + [$add[] | select(. as $r | ($cur | index($r)) | not)]
        )
    )
  ' "$SETTINGS" >"$WORK/new.json" || fail 5 "could not update $SETTINGS"
}

# commit_settings
# Checks $WORK/new.json, backs up settings.json, and replaces it.
# Prints the backup path. Exits 5 when the new file is not an object.
commit_settings() {
  local backup
  if ! json_object_file "$WORK/new.json"; then
    fail 5 "refusing to write $SETTINGS"
  fi
  backup=$(backup_settings) || exit $?
  write_settings_file "$WORK/new.json"
  printf '%s\n' "$backup"
}

# strip_old_hooks
# Writes settings with old vault command hooks removed to $WORK/new.json.
# A group or event is dropped only when this removal emptied it. A group or
# event that was already empty stays. Other keys stay.
strip_old_hooks() {
  # shellcheck disable=SC2016
  jq "${is_old_def}"'
    if (.hooks | type) != "object" then .
    else
      .hooks as $before
      | .hooks |= (
          with_entries(
            .value |= (
              if type != "array" then .
              else
                map(
                  if type == "object" and ((.hooks | type) == "array") then
                    . as $group
                    | .hooks |= map(select(is_old | not))
                    | if (($group.hooks | length) > 0) and ((.hooks | length) == 0) then
                        empty
                      else
                        .
                      end
                  elif is_old then
                    empty
                  else
                    .
                  end
                )
              end
            )
          )
          | with_entries(select(
              ((.value | type) == "array" and (.value | length) == 0
                and (($before[.key] | type) == "array")
                and (($before[.key] | length) > 0))
              | not
            ))
        )
    end
  ' "$SETTINGS" >"$WORK/new.json" || fail 5 "could not update $SETTINGS"
}
