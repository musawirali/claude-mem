#!/usr/bin/env bash
# Shared config, locks, logging, and transcript scrubbing for the vault hooks.
# Sourced by every script. Paths come from the environment (CONTRACTS §1),
# then $VAULT_STATE_DIR/config.json, then the defaults. Nothing here starts
# a Claude process or writes into the vault.

set -uo pipefail

# Callers that source another script after this one use the flag to avoid
# reading config.json twice.
_vault_lib_loaded=1

# --- pure helpers -----------------------------------------------------------

# expand_tilde <path>
# Turns a leading ~ into $HOME. A trailing slash on HOME is dropped.
# Other users' homes are left as written.
expand_tilde() {
  local p="$1" home
  home=${HOME:-}
  if [ -n "$home" ]; then
    home=${home%/}
    [ -n "$home" ] || home=/
  fi
  case "$p" in
    \~) printf '%s\n' "$home" ;;
    \~/*)
      if [ "$home" = / ]; then
        printf '%s\n' "/${p#\~/}"
      else
        printf '%s\n' "$home/${p#\~/}"
      fi
      ;;
    *) printf '%s\n' "$p" ;;
  esac
}

# norm_path <path> <base>
# Absolute path with "." and ".." removed. A relative path starts at base.
# Symlinks are kept as written. A missing tail may still contain "..".
norm_path() {
  local p="$1" base="$2" part out old_ifs noglob
  case "$p" in
    /*) ;;
    *) p="$base/$p" ;;
  esac
  old_ifs=$IFS
  noglob=0
  case $- in
    *f*) ;;
    *) set -f
      noglob=1
      ;;
  esac
  IFS=/
  # shellcheck disable=SC2086 # split on / only; noglob is set
  set -- $p
  IFS=$old_ifs
  [ "$noglob" -eq 1 ] && set +f
  out=""
  for part in "$@"; do
    case "$part" in
      ""|.) ;;
      ..) out=${out%/*} ;;
      *) out="$out/$part" ;;
    esac
  done
  [ -n "$out" ] || out=/
  printf '%s\n' "$out"
}

# normalize_user_path <path>
# Prints an absolute path with ~ expanded and "." and ".." removed.
# Returns 2 when the path is empty or contains a newline.
normalize_user_path() {
  local raw="$1" expanded
  case "$raw" in
    *$'\n'*) return 2 ;;
  esac
  [ -n "$raw" ] || return 2
  expanded=$(expand_tilde "$raw")
  norm_path "$expanded" "${PWD:-/}"
}

# resolve_existing <path>
# Physical path: /bin/pwd -P in the nearest existing directory, then the
# missing tail. A symlink file is not followed; its parent directory is.
resolve_existing() {
  local path="$1" cur tail="" base phys out
  cur=$path
  while [ ! -e "$cur" ] && [ "$cur" != "/" ] && [ -n "$cur" ]; do
    base=$(basename "$cur")
    tail="/$base$tail"
    cur=$(dirname "$cur")
  done
  if [ ! -e "$cur" ]; then
    printf '%s\n' "$path"
    return 0
  fi
  if [ ! -d "$cur" ]; then
    base=$(basename "$cur")
    tail="/$base$tail"
    cur=$(dirname "$cur")
  fi
  if [ -d "$cur" ]; then
    phys=""
    if [ -x /bin/pwd ]; then
      phys=$(cd "$cur" && /bin/pwd -P 2>/dev/null || true)
    fi
    if [ -z "$phys" ]; then
      phys=$(cd "$cur" && pwd -P 2>/dev/null || true)
    fi
    if [ -n "$phys" ]; then
      out="${phys%/}$tail"
      printf '%s\n' "${out:-/}"
      return 0
    fi
  fi
  printf '%s\n' "$path"
}

# path_under <path> <dir>
# True when path is dir or a file inside it. An empty dir matches nothing.
path_under() {
  local path="$1" dir="$2"
  [ -n "$dir" ] || return 1
  dir=${dir%/}
  [ -n "$dir" ] || return 1
  case "$path" in
    "$dir"|"$dir"/*) return 0 ;;
  esac
  return 1
}

# num_or <value> <fallback>
# Prints value when it is an unsigned integer, otherwise fallback.
num_or() {
  local val="$1" fallback="$2"
  case "$val" in
    ''|*[!0-9]*) printf '%s\n' "$fallback" ;;
    *) printf '%s\n' "$val" ;;
  esac
}

# file_bytes <path>
# Byte size of a file. Callers check that the file exists.
file_bytes() {
  wc -c < "$1" | awk '{print $1}'
}

# file_chars <path>
# UTF-8 character count. perl -CS does not follow LC_ALL, so a C locale
# cannot turn an em dash into three characters. Falls back to bytes only
# when the file is not valid UTF-8, and logs that.
file_chars() {
  local n
  n=$(perl -CS -e 'local $/; my $t = <STDIN>; print length($t);' <"$1" 2>/dev/null) || n=""
  if [ -z "$n" ]; then
    log_error chars "not valid UTF-8, counting bytes: $1"
    n=$(wc -c < "$1" | awk '{print $1}')
  fi
  printf '%s\n' "$n"
}

# head_chars <n> <src> <dest>
# Copies the first n UTF-8 characters. substr does not split — or ·.
head_chars() {
  local n="$1" src="$2" dest="$3"
  perl -CS -e 'local $/; my $t = <STDIN>; my $n = 0 + shift; print substr($t, 0, $n);' "$n" <"$src" >"$dest"
}

# safe_sid <id>
# Session ids become filenames. Reject anything that is not a single path segment.
safe_sid() {
  case "$1" in
    ''|*[!A-Za-z0-9._-]*) return 1 ;;
  esac
  return 0
}

# sid8_of <id>
# First eight letters or digits, used in the session-log file name.
sid8_of() {
  local raw
  raw=$(printf '%s' "$1" | tr -cd 'A-Za-z0-9')
  if [ -z "$raw" ]; then
    printf '%s\n' "session"
    return
  fi
  printf '%s\n' "$raw" | cut -c 1-8
}

# iso_to_epoch <stamp>
# Unix seconds for an ISO-8601 UTC stamp. Empty when it cannot be parsed.
# Fractional seconds and a +00:00 offset are accepted.
iso_to_epoch() {
  local raw="$1" stamp epoch
  stamp=$raw
  case "$stamp" in
    *.*) stamp=$(printf '%s' "$stamp" | sed -E 's/\.[0-9]+//') ;;
  esac
  case "$stamp" in
    *+00:00) stamp="${stamp%+00:00}Z" ;;
    *-00:00) stamp="${stamp%-00:00}Z" ;;
  esac
  epoch=$(date -u -j -f "%Y-%m-%dT%H:%M:%SZ" "$stamp" "+%s" 2>/dev/null || true)
  if [ -z "$epoch" ]; then
    epoch=$(date -u -d "$raw" "+%s" 2>/dev/null || true)
  fi
  printf '%s\n' "$epoch"
}

# Identity lists. A missing file leaves both empty and logs ERROR once (CONTRACTS §9b).
_vault_identity_ready=0
_vault_identity_ok=0
_vault_markers=
_vault_manifests=

# trim_space <text>
# Drops leading and trailing whitespace, including CR.
trim_space() {
  local s="$1"
  s=${s#"${s%%[![:space:]]*}"}
  s=${s%"${s##*[![:space:]]}"}
  printf '%s\n' "$s"
}

# valid_segment <name>
# Lowercase path segment, or nothing. The characters are checked literally:
# ^[a-z0-9._-]+$, and not "." or "..". Whitespace inside the name is rejected.
valid_segment() {
  local key
  key=$(printf '%s' "$1" | LC_ALL=C tr '[:upper:]' '[:lower:]')
  case "$key" in
    ""|.|..|*[!0123456789abcdefghijklmnopqrstuvwxyz._-]*) printf '\n' ;;
    *) printf '%s\n' "$key" ;;
  esac
}

# valid_key <key>
# Lowercase owner/repo, or nothing. Exactly one slash, and both halves are
# segments. An owner may start with "_" so the _local fallback is a key.
valid_key() {
  local raw owner repo lo ro
  raw=$(trim_space "$1")
  case "$raw" in
    */*) ;;
    *)
      printf '\n'
      return 0
      ;;
  esac
  case "$raw" in
    */*/*)
      printf '\n'
      return 0
      ;;
  esac
  owner=${raw%%/*}
  repo=${raw#*/}
  lo=$(valid_segment "$owner")
  ro=$(valid_segment "$repo")
  if [ -z "$lo" ] || [ -z "$ro" ]; then
    printf '\n'
    return 0
  fi
  printf '%s\n' "$lo/$ro"
}

# strip_git_suffix <name>
# Removes one trailing .git, ignoring case.
strip_git_suffix() {
  local lower
  lower=$(printf '%s' "$1" | LC_ALL=C tr '[:upper:]' '[:lower:]')
  case "$lower" in
    *.git) lower=${lower%.git} ;;
  esac
  printf '%s\n' "$lower"
}

# path_segments <raw path>
# Non-empty slash segments, one per line. "." and ".." stay as written.
path_segments() {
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
    [ -n "$seg" ] || continue
    printf '%s\n' "$seg"
  done
}

# segment_count <text>
# How many non-empty lines text has.
segment_count() {
  local text="$1" n
  [ -n "$text" ] || {
    printf '0\n'
    return 0
  }
  n=$(printf '%s\n' "$text" | grep -c .)
  printf '%s\n' "$n"
}

# segment_line <text> <n>
# The 1-based line, or nothing.
segment_line() {
  printf '%s\n' "$1" | sed -n "$2p"
}

# key_from_raw_path <raw path>
# owner/repo from a literal path. Drops an Azure "_git" segment. Nothing when
# either half is not a segment, or the owner starts with "_".
key_from_raw_path() {
  local segs n drop owner repo lo ro
  segs=$(path_segments "$1")
  n=$(segment_count "$segs")
  if [ "$n" -ge 3 ]; then
    drop=$((n - 1))
    if [ "$(segment_line "$segs" "$drop")" = "_git" ]; then
      segs=$(printf '%s\n' "$segs" | sed "${drop}d")
      n=$((n - 1))
    fi
  fi
  [ "$n" -ge 2 ] || return 0
  owner=$(segment_line "$segs" "$((n - 1))")
  repo=$(segment_line "$segs" "$n")
  lo=$(valid_segment "$owner")
  ro=$(valid_segment "$repo")
  if [ -z "$lo" ] || [ -z "$ro" ]; then
    return 0
  fi
  case "$lo" in
    _*) return 0 ;;
  esac
  printf '%s\n' "$lo/$ro"
}

# authority_ok <authority>
# True when authority is userinfo plus a non-empty host, with an optional
# numeric port. An IPv6 host is in brackets. Whitespace is rejected.
authority_ok() {
  local auth="$1" hostport host port
  [ -n "$auth" ] || return 1
  case "$auth" in
    *[[:space:]]*) return 1 ;;
  esac
  hostport=$auth
  case "$auth" in
    *@*) hostport=${auth##*@} ;;
  esac
  [ -n "$hostport" ] || return 1
  case "$hostport" in
    \[*\]:*)
      host=${hostport#\[}
      host=${host%%\]*}
      port=${hostport#*\]:}
      [ -n "$host" ] || return 1
      case "$host" in
        *\[*|*\]*) return 1 ;;
      esac
      case "$port" in
        ""|*[!0123456789]*) return 1 ;;
      esac
      [ "[$host]:$port" = "$hostport" ] || return 1
      ;;
    \[*\])
      host=${hostport#\[}
      host=${host%\]}
      [ -n "$host" ] || return 1
      case "$host" in
        *\[*|*\]*) return 1 ;;
      esac
      [ "[$host]" = "$hostport" ] || return 1
      ;;
    \[*) return 1 ;;
    *:*)
      host=${hostport%%:*}
      port=${hostport#*:}
      [ -n "$host" ] || return 1
      case "$port" in
        ""|*[!0123456789]*) return 1 ;;
      esac
      ;;
  esac
  return 0
}

# key_from_scheme <url>
# owner/repo from an https, http, ssh, or git URL. Nothing for a bad authority.
key_from_scheme() {
  local rest auth raw
  rest=${1#*://}
  case "$rest" in
    */*) ;;
    *) return 0 ;;
  esac
  auth=${rest%%/*}
  raw=${rest#*/}
  authority_ok "$auth" || return 0
  key_from_raw_path "$raw"
}

# key_from_scp <url>
# owner/repo from an scp-like URL. A single-letter host is a drive path.
key_from_scp() {
  local host raw
  case "$1" in
    *:*) ;;
    *) return 0 ;;
  esac
  host=${1%%:*}
  raw=${1#*:}
  [ -n "$host" ] || return 0
  case "$host" in
    */*|*[[:space:]]*|[abcdefghijklmnopqrstuvwxyz]) return 0 ;;
  esac
  key_from_raw_path "$raw"
}

# repo_name_from_remote <url>
# owner/repo for a remote URL, or nothing. Lexical only. CONTRACTS §9a.
repo_name_from_remote() {
  local url scheme
  url=$(trim_space "$1")
  [ -n "$url" ] || return 0
  case "$url" in
    *$'\n'*|*$'\r'*) return 0 ;;
  esac
  while [ -n "$url" ] && [ "${url%/}" != "$url" ]; do
    url=${url%/}
  done
  url=$(printf '%s' "$url" | LC_ALL=C tr '[:upper:]' '[:lower:]')
  case "$url" in
    *.git) url=${url%.git} ;;
  esac
  case "$url" in
    *://*)
      scheme=${url%%://*}
      case "$scheme" in
        https|http|ssh|git) key_from_scheme "$url" ;;
        *) return 0 ;;
      esac
      ;;
    *) key_from_scp "$url" ;;
  esac
}

# repo_key_from_checkout <dir>
# _local/<name> from the checkout, or nothing outside git or for a bad name.
# /.git is the main checkout. /.git/modules/ is a submodule. Else a bare repo.
repo_key_from_checkout() {
  local dir="$1" common name top
  common=$(git -C "$dir" rev-parse --path-format=absolute --git-common-dir 2>/dev/null || true)
  [ -n "$common" ] || return 0
  case "$common" in
    */.git)
      name=$(basename "$(dirname "$common")")
      ;;
    */.git/modules/*)
      top=$(git -C "$dir" rev-parse --show-toplevel 2>/dev/null || true)
      [ -n "$top" ] || return 0
      name=$(basename "$top")
      ;;
    *)
      name=$(basename "$common")
      name=$(strip_git_suffix "$name")
      ;;
  esac
  name=$(valid_segment "$name")
  [ -n "$name" ] || return 0
  printf '%s\n' "_local/$name"
}

# base_remote_names <dir>
# Remotes whose gh-resolved config is "base", C-sorted, one name per line.
base_remote_names() {
  local line name
  git -C "$1" config --get-regexp '^remote\.[^.]+\.gh-resolved$' '^base$' 2>/dev/null |
    while IFS= read -r line; do
      name=${line#remote.}
      name=${name%%.gh-resolved*}
      [ -n "$name" ] || continue
      printf '%s\n' "$name"
    done | LC_ALL=C sort
}

# remote_url_key <dir> <name>
# Project key of that remote, or nothing when it is missing or not a project.
remote_url_key() {
  local url
  url=$(git -C "$1" remote get-url -- "$2" 2>/dev/null || true)
  [ -n "$url" ] || return 0
  repo_name_from_remote "$url"
}

# repo_key_from_remotes <dir>
# First key from gh-resolved base, then origin, then upstream. Nothing if none.
repo_key_from_remotes() {
  local dir="$1" name key
  while IFS= read -r name; do
    [ -n "$name" ] || continue
    key=$(remote_url_key "$dir" "$name")
    if [ -n "$key" ]; then
      printf '%s\n' "$key"
      return 0
    fi
  done <<EOF
$(base_remote_names "$dir")
EOF
  for name in origin upstream; do
    key=$(remote_url_key "$dir" "$name")
    if [ -n "$key" ]; then
      printf '%s\n' "$key"
      return 0
    fi
  done
}

# repo_key_for <dir>
# Vault project key (CONTRACTS §9a). Remotes, else _local/<name>, else _local/_scratch.
repo_key_for() {
  local dir="$1" key
  key=$(repo_key_from_remotes "$dir")
  if [ -n "$key" ]; then
    printf '%s\n' "$key"
    return 0
  fi
  key=$(repo_key_from_checkout "$dir")
  if [ -n "$key" ]; then
    printf '%s\n' "$key"
    return 0
  fi
  printf '%s\n' "_local/_scratch"
}

# repo_root_for <dir>
# The worktree's top level, or an empty line outside a git checkout.
# Keeps the prefix of dir. git prints a physical path, and on macOS that
# turns /var into /private/var, which would no longer match the path the hook was given.
repo_root_for() {
  local dir="$1" top phys suffix
  top=$(git -C "$dir" rev-parse --show-toplevel 2>/dev/null || true)
  [ -n "$top" ] || {
    printf '\n'
    return 0
  }
  case "$dir" in
    /*) ;;
    *)
      printf '%s\n' "$top"
      return 0
      ;;
  esac
  phys=$(cd "$dir" 2>/dev/null && pwd -P || true)
  case "$phys" in
    "$top"|"$top"/*) ;;
    *)
      printf '%s\n' "$top"
      return 0
      ;;
  esac
  suffix=${phys#"$top"}
  dir=${dir%/}
  if [ -z "$suffix" ]; then
    printf '%s\n' "$dir"
    return 0
  fi
  printf '%s\n' "${dir%"$suffix"}"
}

# read_name_list <file>
# One trimmed name per line. Blank lines and # comments are skipped.
read_name_list() {
  local line trimmed
  while IFS= read -r line || [ -n "$line" ]; do
    trimmed=$(trim_space "$line")
    case "$trimmed" in
      ""|\#*) continue ;;
    esac
    printf '%s\n' "$trimmed"
  done <"$1"
}

# load_identity_lists
# Reads the shared name lists once. A missing file logs ERROR once and leaves both empty.
load_identity_lists() {
  local markers manifests
  [ "$_vault_identity_ready" -eq 1 ] && return 0
  _vault_identity_ready=1
  _vault_identity_ok=0
  _vault_markers=""
  _vault_manifests=""
  markers="$VAULT_PLUGIN_ROOT/shared/workspace-markers.txt"
  manifests="$VAULT_PLUGIN_ROOT/shared/project-manifests.txt"
  if [ ! -r "$markers" ] || [ ! -r "$manifests" ]; then
    log_error identity "shared list missing"
    return 0
  fi
  _vault_markers=$(read_name_list "$markers") || return 0
  _vault_manifests=$(read_name_list "$manifests") || {
    _vault_markers=""
    return 0
  }
  if [ -z "$_vault_markers" ] && [ -z "$_vault_manifests" ]; then
    return 0
  fi
  _vault_identity_ok=1
}

# list_has_file <dir> <names>
# True when dir directly contains one name as a regular file, not a symlink.
list_has_file() {
  local dir="$1" names="$2" rest name
  rest=$names
  while [ -n "$rest" ]; do
    case "$rest" in
      *$'\n'*)
        name=${rest%%$'\n'*}
        rest=${rest#*$'\n'}
        ;;
      *)
        name=$rest
        rest=""
        ;;
    esac
    [ -z "$name" ] && continue
    if [ -f "$dir/$name" ] && [ ! -L "$dir/$name" ]; then
      return 0
    fi
  done
  return 1
}

# package_workspaces <file>
# True when workspaces is a non-empty array, or an object with a non-empty packages array.
package_workspaces() {
  local file="$1"
  [ -f "$file" ] || return 1
  [ ! -L "$file" ] || return 1
  jq -e '(.workspaces | type == "array" and length > 0) or (.workspaces | type == "object" and (.packages | type == "array" and length > 0))' "$file" >/dev/null 2>&1
}

# cargo_workspace <file>
# True when a line is [workspace] after trailing whitespace is removed.
cargo_workspace() {
  local file="$1" line
  [ -f "$file" ] || return 1
  [ ! -L "$file" ] || return 1
  while IFS= read -r line || [ -n "$line" ]; do
    line=${line%$'\r'}
    line=${line%"${line##*[![:space:]]}"}
    if [ "$line" = "[workspace]" ]; then
      return 0
    fi
  done <"$file"
  return 1
}

# is_monorepo <root>
# True when the checkout is a monorepo (CONTRACTS §9b). Missing lists are not.
is_monorepo() {
  local root="$1"
  load_identity_lists
  [ "$_vault_identity_ok" -eq 1 ] || return 1
  list_has_file "$root" "$_vault_markers" && return 0
  package_workspaces "$root/package.json" && return 0
  cargo_workspace "$root/Cargo.toml" && return 0
  return 1
}

# ignored_dir <name>
# True for a folder that stops a scope walk.
ignored_dir() {
  case "$1" in
    node_modules|vendor|.git|dist|build|target|.venv|__pycache__) return 0 ;;
  esac
  return 1
}

# clean_rel <path>
# Repo-relative POSIX path. Fails when a segment is empty, ., or ...
clean_rel() {
  local rel="$1" part rest out previous
  rel=${rel//\\//}
  rel=$(trim_space "$rel")
  previous=""
  while [ "$rel" != "$previous" ]; do
    previous=$rel
    if [ "${rel#./}" != "$rel" ]; then
      rel=${rel#./}
    elif [ "${rel#/}" != "$rel" ]; then
      rel=${rel#/}
    elif [ -n "$rel" ] && [ "${rel%/}" != "$rel" ]; then
      rel=${rel%/}
    fi
  done
  [ "$rel" = "." ] && rel=""
  rest=$rel
  out=""
  while [ -n "$rest" ]; do
    case "$rest" in
      */*) part=${rest%%/*}; rest=${rest#*/} ;;
      *) part=$rest; rest="" ;;
    esac
    case "$part" in
      ""|.|..) return 1 ;;
    esac
    if [ -z "$out" ]; then
      out=$part
    else
      out="$out/$part"
    fi
  done
  printf '%s\n' "$out"
}

# dir_has_manifest <dir>
# True when the directory directly contains a project manifest file.
dir_has_manifest() {
  list_has_file "$1" "$_vault_manifests"
}

# scope_of_dir <root> <path>
# Scope of a folder, or an empty line at repo level. CONTRACTS §9b.
scope_of_dir() {
  local root="$1" rel="$2" rest part acc found
  if ! is_monorepo "$root"; then
    printf '\n'
    return 0
  fi
  rel=$(clean_rel "$rel") || {
    printf '\n'
    return 0
  }
  rest=$rel
  acc=""
  found=""
  while [ -n "$rest" ]; do
    case "$rest" in
      */*) part=${rest%%/*}; rest=${rest#*/} ;;
      *) part=$rest; rest="" ;;
    esac
    if ignored_dir "$part"; then
      printf '%s\n' "$found"
      return 0
    fi
    if [ -z "$acc" ]; then
      acc=$part
    else
      acc="$acc/$part"
    fi
    if [ -z "$found" ] && dir_has_manifest "$root/$acc"; then
      found=$acc
    fi
  done
  printf '%s\n' "$found"
}

# scope_of_file <root> <path>
# Scope of a file: the scope of its folder. The file need not exist.
scope_of_file() {
  local root="$1" rel="$2" parent
  rel=$(clean_rel "$rel") || {
    printf '\n'
    return 0
  }
  if [ -z "$rel" ]; then
    printf '\n'
    return 0
  fi
  parent=$(dirname "$rel")
  if [ "$parent" = "." ]; then
    printf '\n'
    return 0
  fi
  scope_of_dir "$root" "$parent"
}

# scope_in_root <root> <relpath> <file|dir>
# Scope of a repo-relative path. file uses the parent folder. CONTRACTS §9b.
scope_in_root() {
  local root="$1" rel="$2" kind="$3"
  case "$kind" in
    dir) scope_of_dir "$root" "$rel" ;;
    file) scope_of_file "$root" "$rel" ;;
    *) printf '\n' ;;
  esac
}

# nearest_dir <path>
# The path itself when it is a directory, otherwise the nearest existing parent.
nearest_dir() {
  local dir="${1%/}"
  [ -n "$dir" ] || return 0
  while [ ! -d "$dir" ]; do
    [ "$dir" = "/" ] && return 0
    dir=$(dirname "$dir")
  done
  printf '%s\n' "$dir"
}

# path_below <base> <target>
# Target relative to base, or empty when they are the same directory.
path_below() {
  local base="${1%/}" target="$2"
  case "$target" in
    "$base"|"$base"/) printf '\n' ;;
    "$base"/*) printf '%s\n' "${target#"$base"/}" ;;
    *) printf '\n' ;;
  esac
}

# scope_at <start-dir> <target> <file|dir>
# Repo-relative path via show-prefix, then scope_in_root. Empty outside git.
scope_at() {
  local start="$1" target="$2" kind="$3" existing top prefix extra rel
  existing=$(nearest_dir "$start")
  [ -n "$existing" ] || {
    printf '\n'
    return 0
  }
  top=$(git -C "$existing" rev-parse --show-toplevel 2>/dev/null || true)
  [ -n "$top" ] || {
    printf '\n'
    return 0
  }
  prefix=$(git -C "$existing" rev-parse --show-prefix 2>/dev/null || true)
  extra=$(path_below "$existing" "$target")
  rel="${prefix}${extra}"
  scope_in_root "$top" "$rel" "$kind"
}

# scope_for_file <abs path>
# Scope of a file. A deleted file still resolves from the nearest existing folder.
scope_for_file() {
  local abs="$1"
  scope_at "$(dirname "$abs")" "$abs" file
}

# scope_for_dir <abs dir>
# Scope of a folder. The directory need not exist.
scope_for_dir() {
  local abs="${1%/}"
  scope_at "$abs" "$abs" dir
}

# --- config (CONTRACTS §1) --------------------------------------------------

# State dir first: config.json lives inside it. Env, else ~/.claude/vault-state.
VAULT_STATE_DIR=$(expand_tilde "${VAULT_STATE_DIR:-~/.claude/vault-state}")

# Captured before this file assigns the resolved settings. apply_saved_config
# runs after log_error exists, because a bad config.json logs one ERROR line.
_env_vault_dir=${VAULT_DIR:-}
_env_org_set=0
_env_org=
if [ "${VAULT_GITHUB_ORG+x}" = x ]; then
  _env_org_set=1
  _env_org=$VAULT_GITHUB_ORG
fi
VAULT_SESSION_MODEL=${VAULT_SESSION_MODEL:-haiku}
VAULT_LENS_MODEL=${VAULT_LENS_MODEL:-sonnet}
VAULT_REVIEW_IGNORE_LOGINS=${VAULT_REVIEW_IGNORE_LOGINS:-copilot-pull-request-reviewer}
VAULT_LENS_BATCH=$(num_or "${VAULT_LENS_BATCH:-40}" 40)
VAULT_LENS_BATCH_BYTES=$(num_or "${VAULT_LENS_BATCH_BYTES:-150000}" 150000)
VAULT_LENS_DROP_AFTER=$(num_or "${VAULT_LENS_DROP_AFTER:-4}" 4)
VAULT_LENS_MAX_ROUNDS=$(num_or "${VAULT_LENS_MAX_ROUNDS:-25}" 25)
VAULT_LENS_IMPORT_MAX_ROUNDS=$(num_or "${VAULT_LENS_IMPORT_MAX_ROUNDS:-500}" 500)
VAULT_MEMORY_MAX_BYTES=$(num_or "${VAULT_MEMORY_MAX_BYTES:-5000}" 5000)
VAULT_INJECT_MAX_CHARS=$(num_or "${VAULT_INJECT_MAX_CHARS:-9500}" 9500)
VAULT_PERIODIC_SECONDS=$(num_or "${VAULT_PERIODIC_SECONDS:-1800}" 1800)
VAULT_PERIODIC_MIN_GROWTH=$(num_or "${VAULT_PERIODIC_MIN_GROWTH:-20000}" 20000)
VAULT_REVIEW_SYNC_SECONDS=$(num_or "${VAULT_REVIEW_SYNC_SECONDS:-21600}" 21600)

if [ -z "${VAULT_CLAUDE_BIN:-}" ]; then
  VAULT_CLAUDE_BIN=$(command -v claude 2>/dev/null || true)
fi
if [ -n "$VAULT_CLAUDE_BIN" ]; then
  VAULT_CLAUDE_BIN=$(expand_tilde "$VAULT_CLAUDE_BIN")
fi

# The harvester is a child process, so it only sees exported settings.
export VAULT_DIR VAULT_GITHUB_ORG VAULT_STATE_DIR VAULT_CLAUDE_BIN
export VAULT_SESSION_MODEL VAULT_LENS_MODEL VAULT_REVIEW_IGNORE_LOGINS
export VAULT_LENS_BATCH VAULT_LENS_BATCH_BYTES VAULT_LENS_DROP_AFTER VAULT_LENS_MAX_ROUNDS VAULT_LENS_IMPORT_MAX_ROUNDS
export VAULT_MEMORY_MAX_BYTES VAULT_INJECT_MAX_CHARS
export VAULT_PERIODIC_SECONDS VAULT_PERIODIC_MIN_GROWTH VAULT_REVIEW_SYNC_SECONDS

VAULT_LOG_FILE=$VAULT_STATE_DIR/vault.log
# shellcheck disable=SC2034 # read by the scripts that source this file
VAULT_PENDING_DIR=$VAULT_STATE_DIR/pending
VAULT_LOCKS_DIR=$VAULT_STATE_DIR/locks
# shellcheck disable=SC2034
VAULT_SYNC_STATE=$VAULT_STATE_DIR/review-sync.json
# shellcheck disable=SC2034
VAULT_LENS_DIR=$VAULT_STATE_DIR/lens

_vault_lib_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
if [ -n "${CLAUDE_PLUGIN_ROOT:-}" ]; then
  # shellcheck disable=SC2034
  VAULT_PLUGIN_ROOT=$CLAUDE_PLUGIN_ROOT
else
  # shellcheck disable=SC2034
  VAULT_PLUGIN_ROOT=$(cd "$_vault_lib_dir/.." && pwd)
fi

# Internal timings and caps. Not user settings.
VAULT_LOCK_STALE_MINUTES=10
VAULT_LOCK_WAIT_SECONDS=5
# shellcheck disable=SC2034
VAULT_LOCK_FINAL_ATTEMPTS=20
# shellcheck disable=SC2034
VAULT_LOCK_ONCE=1
# shellcheck disable=SC2034
VAULT_TRANSCRIPT_TAIL_BYTES=120000
# shellcheck disable=SC2034
VAULT_INJECT_LOG_CHARS=1500
# shellcheck disable=SC2034
VAULT_INJECT_README_CHARS=1500
VAULT_ERROR_WINDOW_SECONDS=86400
VAULT_LOG_SCAN_BYTES=262144
# shellcheck disable=SC2034
VAULT_TRUNCATION_MARKER='[vault: truncated]'
# shellcheck disable=SC2034
VAULT_MEMORY_SHRINK_PERCENT=80

unset _vault_lib_dir

# --- logging ----------------------------------------------------------------

# log <component> <message...>
# One line, local time: [YYYY-MM-DD HH:MM:SS] <component>: <message>
log() {
  local component="$1"
  shift
  mkdir -p "$VAULT_STATE_DIR" 2>/dev/null || true
  printf '[%s] %s: %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$component" "$*" >>"$VAULT_LOG_FILE" 2>/dev/null || true
}

# log_error <component> <message...>
# Failures start the message with ERROR so SessionStart can spot them.
log_error() {
  local component="$1"
  shift
  log "$component" "ERROR $*"
}

# json_object_file <path>
# True when the file is exactly one JSON value and that value is an object.
# Empty files, trailing junk, and a second value are rejected.
json_object_file() {
  jq -se 'length == 1 and (.[0] | type == "object")' "$1" >/dev/null 2>&1
}

# config_record <file>
# Prints four lines: status, vault_dir, org_set, org. Status is BAD when the
# file is not one JSON object, a field is not a string, or a field contains
# a newline.
config_record() {
  jq -sr '
    if (length != 1)
       or (.[0] | type) != "object"
       or (.[0] | has("vault_dir") and (.vault_dir | type) != "string")
       or (.[0] | has("github_org") and (.github_org | type) != "string")
       or ((.[0].vault_dir // "") | test("\n"))
       or ((.[0].github_org // "") | test("\n"))
    then "BAD"
    else
      "OK",
      (if (.[0].vault_dir | type) == "string" then .[0].vault_dir else "" end),
      (if (.[0] | has("github_org")) then "1" else "0" end),
      (if (.[0] | has("github_org")) then .[0].github_org else "" end)
    end
  ' "$1" 2>/dev/null || printf '%s\n' BAD
}

# read_config_file <path>
# One jq read of config.json. A missing file leaves the saved values empty.
# Sets _cfg_dir, _cfg_org, _cfg_org_set, and _cfg_bad from the four lines.
read_config_file() {
  local file="$1" status dir org_set org
  if [ ! -e "$file" ] && [ ! -L "$file" ]; then
    return 0
  fi
  status=BAD
  dir=
  org_set=0
  org=
  {
    IFS= read -r status || status=BAD
    IFS= read -r dir || true
    IFS= read -r org_set || true
    IFS= read -r org || true
  } < <(config_record "$file")
  if [ "$status" != "OK" ]; then
    _cfg_bad=1
    return 0
  fi
  _cfg_dir=$dir
  _cfg_org_set=$org_set
  _cfg_org=$org
}

# resolve_vault_dir
# Prints the vault root: non-empty env, else non-empty config, else ~/.claude/vault.
resolve_vault_dir() {
  local raw="$_env_vault_dir"
  if [ -z "$raw" ]; then
    raw=$_cfg_dir
  fi
  if [ -z "$raw" ]; then
    # shellcheck disable=SC2088
    raw='~/.claude/vault'
  fi
  expand_tilde "$raw"
}

# resolve_github_org
# Prints the org. A set env var wins, even when empty; else a present config
# key; else nothing.
resolve_github_org() {
  if [ "$_env_org_set" -eq 1 ]; then
    printf '%s\n' "$_env_org"
    return 0
  fi
  if [ "$_cfg_org_set" = "1" ]; then
    printf '%s\n' "$_cfg_org"
    return 0
  fi
  printf '\n'
}

# apply_saved_config
# Sets VAULT_DIR and VAULT_GITHUB_ORG from the env, then config.json, then
# the defaults. VAULT_SAVED_DIR is the saved vault_dir even when env wins.
# A bad config.json that can affect those settings logs one ERROR line.
apply_saved_config() {
  local file="$VAULT_STATE_DIR/config.json"
  _cfg_dir=
  _cfg_org=
  _cfg_org_set=0
  _cfg_bad=0
  _vault_config_bad=0
  VAULT_SAVED_DIR=
  read_config_file "$file"
  if [ "$_cfg_bad" -eq 1 ]; then
    _vault_config_bad=1
    _cfg_dir=
    _cfg_org=
    _cfg_org_set=0
    if [ -z "$_env_vault_dir" ] || [ "$_env_org_set" -eq 0 ]; then
      log_error config "bad config $file"
    fi
  fi
  # shellcheck disable=SC2034 # read by setup.sh
  VAULT_SAVED_DIR=$_cfg_dir
  VAULT_DIR=$(resolve_vault_dir)
  VAULT_GITHUB_ORG=$(resolve_github_org)
  unset _env_vault_dir _env_org _env_org_set
  unset _cfg_dir _cfg_org _cfg_org_set _cfg_bad
}

apply_saved_config

# recent_errors
# True when vault.log has an ERROR line from the last 24 hours.
recent_errors() {
  local slice now cutoff line ts epoch found
  [ -f "$VAULT_LOG_FILE" ] || return 1
  slice=$(mktemp "${TMPDIR:-/tmp}/vault-log.XXXXXX") || return 1
  tail -c "$VAULT_LOG_SCAN_BYTES" "$VAULT_LOG_FILE" >"$slice" 2>/dev/null || true
  now=$(date +%s)
  cutoff=$((now - VAULT_ERROR_WINDOW_SECONDS))
  found=1
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in
      *': ERROR '*) ;;
      *) continue ;;
    esac
    ts=${line#\[}
    ts=${ts%%\]*}
    epoch=$(date -j -f "%Y-%m-%d %H:%M:%S" "$ts" "+%s" 2>/dev/null || true)
    if [ -z "$epoch" ]; then
      epoch=$(date -d "$ts" "+%s" 2>/dev/null || true)
    fi
    if [ -n "$epoch" ] && [ "$epoch" -ge "$cutoff" ]; then
      found=0
      break
    fi
  done <"$slice"
  rm -f "$slice"
  return "$found"
}

# --- state files ------------------------------------------------------------

# atomic_write <dest>
# Writes stdin to dest via a temp file in the same directory, then renames.
atomic_write() {
  local dest="$1" dir tmp
  dir=$(dirname "$dest")
  mkdir -p "$dir" || return 1
  tmp=$(mktemp "$dir/.tmp.XXXXXX") || return 1
  if cat >"$tmp"; then
    mv "$tmp" "$dest"
    return 0
  fi
  rm -f "$tmp"
  return 1
}

# write_breadcrumb <dest> <sid> <tx> <cwd> <updated> <distilled> <started> <bytes>
# Atomically writes the Stop-hook breadcrumb. started_date is the session log's date.
write_breadcrumb() {
  local dest="$1" sid="$2" tx="$3" cwd="$4" updated="$5" distilled="$6" started="$7" bytes="$8"
  local payload
  payload=$(jq -n \
    --arg sid "$sid" --arg tx "$tx" --arg cwd "$cwd" --arg started "$started" \
    --argjson updated "$updated" --argjson distilled "$distilled" --argjson bytes "$bytes" \
    '{session_id:$sid, transcript_path:$tx, cwd:$cwd, updated_at:$updated,
      last_distilled_at:$distilled, started_date:$started, transcript_bytes:$bytes}') || return 1
  printf '%s\n' "$payload" | atomic_write "$dest"
}

# --- locks (directory + pid file) ------------------------------------------

# lock_owner_dead <dir>
# True when the pid file is missing, not a number, or kill -0 fails.
lock_owner_dead() {
  local lock="$1" pid
  [ -f "$lock/pid" ] || return 0
  pid=$(cat "$lock/pid" 2>/dev/null || true)
  case "$pid" in
    ''|*[!0-9]*) return 0 ;;
  esac
  if kill -0 "$pid" 2>/dev/null; then
    return 1
  fi
  return 0
}

# lock_is_old <dir>
# True when the directory is older than the stale limit.
lock_is_old() {
  local lock="$1"
  [ -d "$lock" ] || return 1
  [ -n "$(find "$lock" -prune -mmin +"$VAULT_LOCK_STALE_MINUTES" 2>/dev/null)" ]
}

# steal_lock <dir>
# Takes a lock whose owner is dead or which is older than 10 minutes.
# Renames it aside before removing it, so a live owner is not unlinked in place.
steal_lock() {
  local lock="$1" dest
  [ -d "$lock" ] || return 1
  if ! lock_owner_dead "$lock" && ! lock_is_old "$lock"; then
    return 1
  fi
  dest="${lock}.stolen.$$.${RANDOM}"
  if mv "$lock" "$dest" 2>/dev/null; then
    rm -rf "$dest"
    log lock "stole $(basename "$lock")"
    return 0
  fi
  return 1
}

# acquire_lock <name> <attempts>
# mkdir lock under $VAULT_STATE_DIR/locks/<name>. Tries attempts times.
acquire_lock() {
  local name="$1" max="$2" lock i got
  lock="$VAULT_LOCKS_DIR/$name"
  mkdir -p "$VAULT_LOCKS_DIR" 2>/dev/null || return 1
  i=0
  while [ "$i" -lt "$max" ]; do
    if mkdir "$lock" 2>/dev/null; then
      if printf '%s\n' "$$" >"$lock/pid"; then
        got=$(cat "$lock/pid" 2>/dev/null || true)
        if [ "$got" = "$$" ]; then
          return 0
        fi
      fi
      log_error lock "could not record pid for $name"
      rm -rf "$lock" 2>/dev/null || true
      return 1
    fi
    steal_lock "$lock" || true
    if mkdir "$lock" 2>/dev/null; then
      if printf '%s\n' "$$" >"$lock/pid"; then
        got=$(cat "$lock/pid" 2>/dev/null || true)
        if [ "$got" = "$$" ]; then
          return 0
        fi
      fi
      rm -rf "$lock" 2>/dev/null || true
      return 1
    fi
    i=$((i + 1))
    if [ "$i" -lt "$max" ]; then
      sleep "$VAULT_LOCK_WAIT_SECONDS"
    fi
  done
  return 1
}

# release_lock <name>
# Removes the lock only when the pid file is still this process.
release_lock() {
  local name="$1" lock pid
  lock="$VAULT_LOCKS_DIR/$name"
  [ -d "$lock" ] || return 0
  pid=$(cat "$lock/pid" 2>/dev/null || true)
  if [ "$pid" != "$$" ]; then
    log_error lock "refusing to release $name (owner ${pid:-missing})"
    return 1
  fi
  rm -f "$lock/pid"
  if ! rmdir "$lock" 2>/dev/null; then
    log_error lock "rmdir $name failed"
    return 1
  fi
  return 0
}

# --- prompts and claude -----------------------------------------------------

# render_template <src> <dest>
# Replaces {{TOKENS}} from TPL_* environment variables. Values are inserted
# literally, so a path containing / or & is not reinterpreted, and a value
# that itself contains a {{TOKEN}} is not expanded again.
render_template() {
  local src="$1" dest="$2"
  : "${TPL_TRANSCRIPT:=}"
  : "${TPL_CWD:=}"
  : "${TPL_PROJECT:=}"
  : "${TPL_LOG_REL:=}"
  : "${TPL_DATE:=}"
  : "${TPL_SID8:=}"
  : "${TPL_MEMORY_MAX_BYTES:=}"
  : "${TPL_IN_FILE:=}"
  : "${TPL_OUT_FILE:=}"
  : "${TPL_VAULT_DIR:=}"
  : "${TPL_SCOPES:=}"
  : "${TPL_REVIEWED:=}"
  export TPL_TRANSCRIPT TPL_CWD TPL_PROJECT TPL_LOG_REL TPL_DATE TPL_SID8
  export TPL_MEMORY_MAX_BYTES TPL_IN_FILE TPL_OUT_FILE TPL_VAULT_DIR
  export TPL_SCOPES TPL_REVIEWED
  if [ ! -f "$src" ]; then
    log_error template "missing prompt $src"
    return 1
  fi
  if ! awk '
    function swap(token) {
      if (token == "{{TRANSCRIPT}}") return ENVIRON["TPL_TRANSCRIPT"]
      if (token == "{{CWD}}") return ENVIRON["TPL_CWD"]
      if (token == "{{PROJECT}}") return ENVIRON["TPL_PROJECT"]
      if (token == "{{LOG_REL}}") return ENVIRON["TPL_LOG_REL"]
      if (token == "{{DATE}}") return ENVIRON["TPL_DATE"]
      if (token == "{{SID8}}") return ENVIRON["TPL_SID8"]
      if (token == "{{MEMORY_MAX_BYTES}}") return ENVIRON["TPL_MEMORY_MAX_BYTES"]
      if (token == "{{IN_FILE}}") return ENVIRON["TPL_IN_FILE"]
      if (token == "{{OUT_FILE}}") return ENVIRON["TPL_OUT_FILE"]
      if (token == "{{VAULT_DIR}}") return ENVIRON["TPL_VAULT_DIR"]
      if (token == "{{SCOPES}}") return ENVIRON["TPL_SCOPES"]
      if (token == "{{REVIEWED}}") return ENVIRON["TPL_REVIEWED"]
      return token
    }
    {
      rest = $0
      out = ""
      while (1) {
        i = index(rest, "{{")
        if (i == 0) { out = out rest; break }
        out = out substr(rest, 1, i - 1)
        rest = substr(rest, i)
        j = index(rest, "}}")
        if (j == 0) { out = out rest; break }
        token = substr(rest, 1, j + 1)
        out = out swap(token)
        rest = substr(rest, j + 2)
      }
      print out
    }
  ' "$src" >"$dest"; then
    log_error template "render failed for $src"
    return 1
  fi
  return 0
}

# clear_tpl
# Drops prompt placeholders so a later claude process does not inherit them.
clear_tpl() {
  unset TPL_TRANSCRIPT TPL_CWD TPL_PROJECT TPL_LOG_REL TPL_DATE TPL_SID8
  unset TPL_MEMORY_MAX_BYTES TPL_IN_FILE TPL_OUT_FILE TPL_VAULT_DIR
  unset TPL_SCOPES TPL_REVIEWED
}

# node_ok
# Effect 4 needs Node 22.19 or newer. The harvester will not start on less.
node_ok() {
  command -v node >/dev/null 2>&1 || return 1
  node -e 'const p=process.versions.node.split(".").map(Number); if (p[0]>22 || (p[0]===22 && p[1]>=19)) process.exit(0); process.exit(1);'
}

# write_classifier_reply <claude-json> <dest>
# Pulls .result out of `claude --output-format json`, drops one surrounding
# Markdown fence, and writes the reply atomically. lens apply checks the schema.
# A missing or empty .result leaves no dest file and no reply temp behind.
write_classifier_reply() {
  local json="$1" dest="$2" result tmp dir
  result=$(jq -r '.result // empty' "$json" 2>/dev/null || true)
  if [ -z "$result" ]; then
    log_error claude "classifier reply has no result"
    rm -f "$dest"
    return 1
  fi
  dir=$(dirname "$dest")
  mkdir -p "$dir" 2>/dev/null || true
  tmp=$(mktemp "$dir/reply.XXXXXX") || return 1
  if ! printf '%s' "$result" | perl -0777 -pe 's/\A```[A-Za-z0-9]*\n([\s\S]*)\n```\s*\z/$1/' >"$tmp"; then
    rm -f "$tmp" "$dest"
    return 1
  fi
  if ! mv "$tmp" "$dest"; then
    rm -f "$tmp" "$dest"
    return 1
  fi
  if [ ! -s "$dest" ]; then
    rm -f "$dest"
    log_error claude "classifier reply was empty"
    return 1
  fi
  return 0
}

# invoke_claude <model> <prompt-file> <session|lens> [out-file]
# Headless claude with no MCP servers and no saved session. Sets CLAUDE_RC.
# Tools are pinned with --tools so a user's allow rules cannot add Bash.
# session: vault edits only, prompt as the -p argument, cwd left to the caller.
# lens: no tools. The prompt is stdin. The JSON reply is written to out-file.
invoke_claude() {
  local model="$1" prompt_file="$2" mode="$3"
  local out_file="${4:-}" prompt stdout
  CLAUDE_RC=127
  mkdir -p "$VAULT_STATE_DIR" 2>/dev/null || true
  if [ -z "${VAULT_CLAUDE_BIN:-}" ] || [ ! -x "$VAULT_CLAUDE_BIN" ]; then
    log_error claude "binary missing (${VAULT_CLAUDE_BIN:-unset})"
    return 127
  fi
  if [ ! -f "$prompt_file" ]; then
    log_error claude "prompt missing $prompt_file"
    return 1
  fi
  if [ "$mode" = "lens" ]; then
    # The out file exists only after exit 0 and a non-empty .result.
    rm -f "$out_file"
    stdout=$(mktemp "${TMPDIR:-/tmp}/vault-claude.XXXXXX") || return 1
    VAULT_LOGGER_ACTIVE=1 "$VAULT_CLAUDE_BIN" -p \
      --model "$model" \
      --tools "" \
      --output-format json \
      --strict-mcp-config \
      --mcp-config '{"mcpServers":{}}' \
      --no-session-persistence \
      <"$prompt_file" >"$stdout" 2>>"$VAULT_LOG_FILE"
    CLAUDE_RC=$?
    log claude "exit=$CLAUDE_RC mode=lens model=$model"
    if [ "$CLAUDE_RC" -ne 0 ]; then
      rm -f "$stdout" "$out_file"
      return "$CLAUDE_RC"
    fi
    if ! write_classifier_reply "$stdout" "$out_file"; then
      rm -f "$stdout" "$out_file"
      CLAUDE_RC=1
      return 1
    fi
    rm -f "$stdout"
    return 0
  fi
  prompt=$(cat "$prompt_file")
  VAULT_LOGGER_ACTIVE=1 "$VAULT_CLAUDE_BIN" -p "$prompt" \
    --model "$model" \
    --tools "Read,Write,Edit,Glob,Grep" \
    --permission-mode acceptEdits \
    --strict-mcp-config \
    --mcp-config '{"mcpServers":{}}' \
    --no-session-persistence \
    </dev/null >>"$VAULT_LOG_FILE" 2>&1
  CLAUDE_RC=$?
  log claude "exit=$CLAUDE_RC mode=session model=$model"
  return "$CLAUDE_RC"
}

# vault_spawn <script> [args...]
# Detaches a worker so the hook can exit without waiting and without SIGHUP
# killing it. The subshell is what makes the background job an orphan.
vault_spawn() {
  local script="$1"
  shift
  if [ ! -f "$script" ]; then
    log_error spawn "missing $script"
    return 1
  fi
  (
    nohup bash "$script" "$@" </dev/null >>"$VAULT_LOG_FILE" 2>&1 &
  )
  return 0
}

# --- transcript scrubber ----------------------------------------------------

# scrub_file <path>
# Replaces every match of plugin/shared/secret-patterns.txt with [REDACTED].
# Fail closed: a missing file, a pattern that does not compile, or perl
# missing leaves the input untouched and returns non-zero. An empty result
# is also a failure, so a flush never sends a blank transcript on.
scrub_file() {
  local src="$1" tmp err patterns line
  [ -f "$src" ] || return 1
  patterns=$VAULT_PLUGIN_ROOT/shared/secret-patterns.txt
  if [ ! -f "$patterns" ]; then
    log_error scrub "pattern file missing ($patterns)"
    return 1
  fi
  if ! command -v perl >/dev/null 2>&1; then
    log_error scrub "perl missing"
    return 1
  fi
  tmp=$(mktemp "${TMPDIR:-/tmp}/vault-scrub.XXXXXX") || return 1
  err=$(mktemp "${TMPDIR:-/tmp}/vault-scrub-err.XXXXXX") || {
    rm -f "$tmp"
    return 1
  }
  if ! perl - "$patterns" "$src" "$tmp" >"$err" 2>&1 <<'PERL'
use strict;
use warnings;
my ($pat_file, $in_file, $out_file) = @ARGV;
open my $pf, '<', $pat_file or die "open patterns: $!\n";
my @compiled;
while (my $line = <$pf>) {
  $line =~ s/\r?\n\z//;
  next if $line =~ /^\s*$/;
  next if $line =~ /^\s*#/;
  my $re = eval { qr/$line/ };
  if ($@ || !defined $re) {
    die "pattern does not compile: $line\n";
  }
  push @compiled, $re;
}
close $pf;
open my $in, '<', $in_file or die "open input: $!\n";
my $text = do { local $/; <$in> };
close $in;
$text = '' if !defined $text;
for my $re (@compiled) {
  $text =~ s/$re/[REDACTED]/g;
}
open my $out, '>', $out_file or die "open output: $!\n";
print {$out} $text;
close $out;
PERL
  then
    line=$(head -n 1 "$err" 2>/dev/null || true)
    log_error scrub "failed on $src${line:+: $line}"
    rm -f "$tmp" "$err"
    return 1
  fi
  rm -f "$err"
  if [ ! -s "$tmp" ]; then
    log_error scrub "empty output for $src"
    rm -f "$tmp"
    return 1
  fi
  mv "$tmp" "$src"
  return 0
}
