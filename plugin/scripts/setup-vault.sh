# Vault paths, cloud detection, and template copy. Sourced by setup.sh.

# shellcheck shell=bash

if [ "${_vault_lib_loaded:-0}" != 1 ]; then
  # shellcheck source-path=SCRIPTDIR
  # shellcheck source=lib.sh
  . "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
fi

# strip_trail <path>
# Prints path without a trailing slash. Root stays "/".
strip_trail() {
  local p="$1"
  while [ -n "$p" ] && [ "$p" != "/" ] && [ "${p%/}" != "$p" ]; do
    p=${p%/}
  done
  printf '%s\n' "$p"
}

# physical_home
# Prints $HOME with symlinks resolved and no trailing slash.
physical_home() {
  local home
  if [ -n "${_phys_home:-}" ]; then
    printf '%s\n' "$_phys_home"
    return 0
  fi
  home=$(strip_trail "$(resolve_existing "${HOME%/}")")
  _phys_home=$home
  printf '%s\n' "$_phys_home"
}

# cloud_from_storage_name <name>
# CloudStorage folder name to a provider label. Prints one line.
cloud_from_storage_name() {
  local name="$1"
  case "$name" in
    Dropbox*) printf '%s\n' "Dropbox" ;;
    GoogleDrive*) printf '%s\n' "Google Drive" ;;
    OneDrive*) printf '%s\n' "OneDrive" ;;
    Box*) printf '%s\n' "Box" ;;
    *-*) printf '%s\n' "${name%%-*}" ;;
    *) printf '%s\n' "$name" ;;
  esac
}

# cloud_from_segments <path>
# Prints Dropbox, Google Drive, or OneDrive when a path segment says so.
# Returns 1 when none of those segments are present.
cloud_from_segments() {
  local rest="$1" seg
  while [ -n "$rest" ]; do
    case "$rest" in
      /*) rest=${rest#/} ;;
    esac
    [ -n "$rest" ] || break
    case "$rest" in
      */*) seg=${rest%%/*}; rest=${rest#*/} ;;
      *) seg=$rest; rest= ;;
    esac
    case "$seg" in
      Dropbox|Dropbox\ \(*)
        printf '%s\n' "Dropbox"
        return 0
        ;;
      "Google Drive")
        printf '%s\n' "Google Drive"
        return 0
        ;;
      OneDrive|OneDrive\ -*)
        printf '%s\n' "OneDrive"
        return 0
        ;;
    esac
  done
  return 1
}

# cloud_name <physical_dir>
# Provider from the physical path, or nothing. iCloud and CloudStorage are
# judged against the physical home; the other names match any path segment.
cloud_name() {
  local dir home icloud store rest name
  dir=$(strip_trail "$1")
  home=$(physical_home)
  icloud="$home/Library/Mobile Documents"
  store="$home/Library/CloudStorage"
  if path_under "$dir" "$icloud"; then
    printf '%s\n' "iCloud Drive"
    return 0
  fi
  case "$dir" in
    "$store"/*)
      rest=${dir#"$store"/}
      name=${rest%%/*}
      if [ -n "$name" ]; then
        cloud_from_storage_name "$name"
        return 0
      fi
      ;;
  esac
  cloud_from_segments "$dir" || true
}

# vault_overlaps_state <vault>
# True when the physical vault is the state dir, inside it, or holds it.
# "/" holds every state dir. resolve_existing prints nothing for "/", so the
# raw path is checked before that.
vault_overlaps_state() {
  local raw phys state
  raw=$(strip_trail "$1")
  if [ "$raw" = "/" ]; then
    return 0
  fi
  phys=$(strip_trail "$(resolve_existing "$1")")
  state=$(strip_trail "$(resolve_existing "$(norm_path "$VAULT_STATE_DIR" "${PWD:-/}")")")
  if [ -z "$phys" ] || [ "$phys" = "/" ] || [ -z "$state" ] || [ "$state" = "/" ]; then
    return 0
  fi
  path_under "$phys" "$state" && return 0
  path_under "$state" "$phys" && return 0
  return 1
}

# reject_bad_vault <path>
# Exits 2 when path is an existing non-folder or overlaps the state dir.
reject_bad_vault() {
  local vault="$1"
  if [ -L "$vault" ] && [ ! -d "$vault" ]; then
    fail 2 "not a folder: $vault"
  fi
  if [ -e "$vault" ] && [ ! -d "$vault" ]; then
    fail 2 "not a folder: $vault"
  fi
  if vault_overlaps_state "$vault"; then
    fail 2 "vault overlaps state dir: $vault"
  fi
}

# saved_vault_dir
# Prints the vault_dir lib.sh already read, or nothing when that key is absent.
# Exits 2 when config.json was rejected. Does not read the file again.
saved_vault_dir() {
  if [ "${_vault_config_bad:-0}" = 1 ]; then
    printf '%s\n' "not a JSON object: $VAULT_STATE_DIR/config.json" >&2
    exit 2
  fi
  printf '%s\n' "${VAULT_SAVED_DIR:-}"
}

# resolve_vault [path]
# Sets _vault and _source. An argument wins, then config.json, then the default.
# VAULT_DIR in the environment is ignored. Exits 2 on a bad path.
resolve_vault() {
  local saved rc
  if [ "$#" -gt 0 ]; then
    _vault=$(normalize_user_path "$1")
    rc=$?
    [ "$rc" -eq 0 ] || fail 2 "bad vault path"
    _source=argument
    return 0
  fi
  saved=$(saved_vault_dir) || exit $?
  if [ -n "$saved" ]; then
    _vault=$(normalize_user_path "$saved")
    rc=$?
    [ "$rc" -eq 0 ] || fail 2 "bad vault path"
    _source=saved
    return 0
  fi
  # shellcheck disable=SC2088
  _vault=$(normalize_user_path "~/.claude/vault")
  rc=$?
  [ "$rc" -eq 0 ] || fail 2 "bad vault path"
  _source=default
}

# template_files
# Relative paths of files in the vault template, C-sorted, one per line.
template_files() {
  local path
  (
    cd "$TEMPLATE" || exit 1
    find . \( -type f -o -type l \) -print | LC_ALL=C sort |
      while IFS= read -r path; do
        printf '%s\n' "${path#./}"
      done
  )
}

# missing_files <vault>
# Template files that are not already in the vault, one relative path per line.
# An existing symlink counts as present.
missing_files() {
  local vault="$1" rel dest
  while IFS= read -r rel; do
    [ -n "$rel" ] || continue
    dest="$vault/$rel"
    if [ -e "$dest" ] || [ -L "$dest" ]; then
      continue
    fi
    printf '%s\n' "$rel"
  done <<EOF
$(template_files)
EOF
}

# copy_missing <vault> <listfile>
# Copies each missing template file. Never replaces a file or a symlink.
# Appends the copied relative paths to listfile.
copy_missing() {
  local vault="$1" list="$2" rel dest dir
  : >"$list"
  while IFS= read -r rel; do
    [ -n "$rel" ] || continue
    dest="$vault/$rel"
    if [ -e "$dest" ] || [ -L "$dest" ]; then
      continue
    fi
    dir=$(dirname "$dest")
    mkdir -p "$dir" || fail 5 "could not create $dir"
    cp "$TEMPLATE/$rel" "$dest" || fail 5 "could not copy $rel"
    printf '%s\n' "$rel" >>"$list"
  done <<EOF
$(missing_files "$vault")
EOF
}

# print_check [added-file]
# The check object. Pass a file of copied paths to include "added".
print_check() {
  local with_added="${1:-}" phys exists cloud missing hooks skills added base
  phys=$(strip_trail "$(resolve_existing "$_vault")")
  if [ -d "$_vault" ]; then
    exists=true
  else
    exists=false
  fi
  cloud=$(cloud_name "$phys")
  missing_files "$_vault" >"$WORK/missing.txt"
  missing=$(json_lines "$WORK/missing.txt")
  list_old_hooks >"$WORK/hooks.json" || fail 5 "could not read $SETTINGS"
  list_old_skills >"$WORK/skills.txt"
  hooks=$(cat "$WORK/hooks.json")
  skills=$(json_lines "$WORK/skills.txt")
  base=$(jq -nc \
    --arg vault_dir "$_vault" \
    --arg source "$_source" \
    --arg physical_dir "$phys" \
    --argjson exists "$exists" \
    --arg cloud "$cloud" \
    --argjson missing "$missing" \
    --argjson old_hooks "$hooks" \
    --argjson old_skills "$skills" \
    --arg settings_file "$SETTINGS" \
    '{vault_dir:$vault_dir, source:$source, physical_dir:$physical_dir, exists:$exists,
      cloud:(if $cloud == "" then null else $cloud end),
      missing:$missing, old_hooks:$old_hooks, old_skills:$old_skills,
      settings_file:$settings_file}')
  if [ -n "$with_added" ]; then
    added=$(json_lines "$with_added")
    jq -nc --argjson base "$base" --argjson added "$added" '$base + {added:$added}'
  else
    printf '%s\n' "$base"
  fi
}
