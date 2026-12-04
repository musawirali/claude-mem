#!/usr/bin/env bash
# Which project and scopes a session belongs to (CONTRACTS §9e).
# Sourced after lib.sh. Repo keys and scopes come from repo_key_for,
# repo_root_for, scope_for_file, and scope_for_dir. A reviewed PR's key
# comes from the brief meta file.

# shellcheck shell=bash

# norm_path <path> <base>
# Absolute path with "." and ".." removed. A relative path starts at base.
# Vault exclusion compares this before symlink resolution, including a path
# whose missing tail still contains "..".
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

# resolve_existing <path>
# Physical path: cd to the nearest existing directory and /bin/pwd -P, then
# the missing tail. /bin/pwd -P uses the filesystem's own case, so vault and
# state exclusion still match when the typed case differs. A symlink file is
# not followed; its parent directory is.
resolve_existing() {
  local path="$1" cur tail="" base phys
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
      printf '%s\n' "${phys%/}$tail"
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

# clean_scope <text>
# One scope path, or nothing when it would be unsafe to join or to write as
# one YAML list item. Rejects a leading slash, an empty, "." or ".." segment,
# a control character, a quote, a comma, and an apostrophe. "@", "+", and
# spaces stay.
clean_scope() {
  local sc part rest stripped
  sc=$(trim_space "$1")
  while [ -n "$sc" ] && [ "${sc%/}" != "$sc" ]; do
    sc=${sc%/}
  done
  sc=${sc#./}
  [ -n "$sc" ] || return 0
  case "$sc" in
    /*|*\"*|*,*|*"'"*) return 0 ;;
  esac
  stripped=$(printf '%s' "$sc" | tr -d '[:cntrl:]')
  [ "$stripped" = "$sc" ] || return 0
  rest=$sc
  while [ -n "$rest" ]; do
    case "$rest" in
      */*) part=${rest%%/*}; rest=${rest#*/} ;;
      *) part=$rest; rest="" ;;
    esac
    case "$part" in
      ""|.|..) return 0 ;;
    esac
  done
  printf '%s\n' "$sc"
}

# sort_csv <file>
# Unique lines, C-sorted, comma-separated. Empty when the file is empty.
sort_csv() {
  local line out=""
  [ -s "$1" ] || return 0
  while IFS= read -r line; do
    [ -n "$line" ] || continue
    if [ -z "$out" ]; then
      out=$line
    else
      out="$out,$line"
    fi
  done <<EOF
$(LC_ALL=C sort -u "$1" 2>/dev/null || true)
EOF
  printf '%s\n' "$out"
}

# append_csv <list> <item>
# Adds item once, keeping the existing order.
append_csv() {
  local cur="$1" item="$2"
  [ -n "$item" ] || {
    printf '%s\n' "$cur"
    return 0
  }
  case ",$cur," in
    *,"$item",*) printf '%s\n' "$cur" ;;
    *)
      if [ -z "$cur" ]; then
        printf '%s\n' "$item"
      else
        printf '%s\n' "$cur,$item"
      fi
      ;;
  esac
}

# parse_pr_ref <ref>
# "owner<TAB>repo<TAB>number" for owner/repo#n or a pull URL. Status 1 otherwise.
# The repo key is not derived here.
parse_pr_ref() {
  local ref rest owner repo num extra
  ref=$(trim_space "$1")
  case "$ref" in
    \"*\") ref=${ref#\"}; ref=${ref%\"} ;;
    \'*\') ref=${ref#\'}; ref=${ref%\'} ;;
  esac
  case "$ref" in
    *://*)
      ref=${ref%%\?*}
      ref=${ref%%#*}
      rest=${ref#*://}
      rest=${rest#*/}
      owner=${rest%%/*}
      [ "$rest" != "$owner" ] || return 1
      rest=${rest#*/}
      repo=${rest%%/*}
      [ "$rest" != "$repo" ] || return 1
      rest=${rest#*/}
      case "$rest" in
        pull/*) rest=${rest#pull/} ;;
        *) return 1 ;;
      esac
      num=${rest%%[^0-9]*}
      [ -n "$num" ] || return 1
      extra=${rest#"$num"}
      case "$extra" in
        ""|/*) ;;
        *) return 1 ;;
      esac
      ;;
    *#*)
      rest=${ref%%#*}
      extra=${ref#*#}
      num=${extra%%[^0-9]*}
      [ -n "$num" ] || return 1
      extra=${extra#"$num"}
      case "$extra" in
        ""|/*|\?*) ;;
        *) return 1 ;;
      esac
      owner=${rest%%/*}
      repo=${rest#*/}
      [ "$repo" != "$rest" ] || return 1
      case "$repo" in
        */*) return 1 ;;
      esac
      ;;
    *) return 1 ;;
  esac
  case "$num" in
    *[!0-9]*) return 1 ;;
  esac
  [ -n "$owner" ] && [ -n "$repo" ] || return 1
  printf '%s\t%s\t%s\n' "$owner" "$repo" "$num"
}

# meta_for <owner> <repo> <number>
# Path of briefs/<owner>/<key>-<n>.meta.json whose repo matches, ignoring case.
# The key is whatever the file was stored under; it is not recomputed.
meta_for() {
  local owner="$1" repo="$2" num="$3" dir had f shown want got file_num
  owner=$(valid_key "$owner")
  repo=$(strip_git_suffix "$repo")
  [ -n "$owner" ] && [ -n "$repo" ] || return 0
  case "$num" in
    ""|*[!0-9]*) return 0 ;;
  esac
  want="${owner}/${repo}"
  dir="$VAULT_STATE_DIR/briefs/$owner"
  [ -d "$dir" ] || return 0
  had=0
  shopt -q nullglob || had=1
  shopt -s nullglob
  set -- "$dir"/*-"$num".meta.json
  [ "$had" -eq 1 ] && shopt -u nullglob
  for f in "$@"; do
    [ -f "$f" ] || continue
    shown=$(jq -r '.repo // empty' "$f" 2>/dev/null || true)
    case "$shown" in
      */*) ;;
      *) continue ;;
    esac
    got="$(valid_key "${shown%%/*}")/$(strip_git_suffix "${shown#*/}")"
    [ "$got" = "$want" ] || continue
    file_num=$(jq -r 'if (.number | type) == "number" then (.number | floor | tostring) elif (.number | type) == "string" then .number else empty end' "$f" 2>/dev/null || true)
    [ "$file_num" = "$num" ] || continue
    printf '%s\n' "$f"
    return 0
  done
}

# extract_facts <transcript> <dest>
# Edits and --pr refs from the raw transcript. A tool_use is skipped when any
# tool_result with its id has is_error true. Context stdout is never read.
extract_facts() {
  local tx="$1" dest="$2" prog rc
  [ -f "$tx" ] || return 1
  prog=$(mktemp "${TMPDIR:-/tmp}/vault-jq.XXXXXX") || return 1
  cat >"$prog" <<'JQ'
def content_items:
  if (.message | type) == "object" and (.message.content | type) == "array" then
    .message.content[] | select(type == "object")
  elif (.message | type) == "object" and (.message.content | type) == "object" then
    .message.content | select(type == "object")
  else empty end;

def error_ids:
  [ .[]
    | select(type == "object")
    | content_items
    | select(type == "object")
    | select(.type == "tool_result" and .is_error == true and (.tool_use_id | type) == "string")
    | .tool_use_id
  ] | unique;

def failed($ids; $id):
  ($id | type) == "string" and (($ids | index($id)) != null);

def edit_path($t):
  if $t.name == "NotebookEdit" then ($t.input.notebook_path // "")
  elif ($t.name == "Edit" or $t.name == "Write" or $t.name == "MultiEdit") then ($t.input.file_path // "")
  else "" end;

def pr_refs($cmd):
  [ $cmd
    | scan("harvest\\.mjs[\"']?(?:[ \\t]+|\"[^\"]*\"|'[^']*'|[^ \\t\\n;&|\"'])*")
    | select(test("(^|[[:space:]])context([[:space:]]|$)"))
    | scan("--pr(?:=|[[:space:]]+)(\"([^\"]*)\"|\\x27([^\\x27]*)\\x27|([^[:space:];|&]+))")
    | if type == "array" then (.[1] // .[2] // .[3] // "") else . end
    | select(type == "string" and length > 0)
  ];

(error_ids) as $bad
| {
    edits: [
      .[]
      | select(type == "object")
      | select(.type == "assistant")
      | content_items
      | select(type == "object")
      | select(.type == "tool_use")
      | select(.name == "Edit" or .name == "Write" or .name == "MultiEdit" or .name == "NotebookEdit")
      | select(failed($bad; .id) | not)
      | edit_path(.)
      | select(type == "string" and length > 0)
    ],
    refs: [
      .[]
      | select(type == "object")
      | select(.type == "assistant")
      | content_items
      | select(type == "object")
      | select(.type == "tool_use" and .name == "Bash")
      | select(failed($bad; .id) | not)
      | pr_refs(.input.command // "")[]
    ]
  }
JQ
  jq -s -f "$prog" "$tx" >"$dest"
  rc=$?
  rm -f "$prog"
  return "$rc"
}

# pick_project <edits-file> <cwd-key>
# Repo key with the most edited paths. Ties go to the cwd key, then to the
# first edited key. The file is "key<TAB>path" in transcript order.
pick_project() {
  awk -F '\t' -v cwd="$2" '
    $1 == "" { next }
    {
      c[$1]++
      if (!($1 in seen)) {
        seen[$1] = 1
        order[++n] = $1
      }
    }
    END {
      best = ""
      bn = -1
      for (i = 1; i <= n; i++) {
        k = order[i]
        if (c[k] > bn) {
          best = k
          bn = c[k]
        } else if (c[k] == bn && k == cwd) {
          best = k
        }
      }
      print best
    }
  ' "$1"
}

# save_session
# Copies the place_session locals into the globals flush.sh reads.
save_session() {
  # shellcheck disable=SC2034
  SESSION_PROJECT=$project
  # shellcheck disable=SC2034
  SESSION_SCOPES=$scopes
  # shellcheck disable=SC2034
  SESSION_REVIEWED=$reviewed
}

# place_session <transcript> <cwd>
# Sets SESSION_PROJECT, SESSION_SCOPES, and SESSION_REVIEWED.
# Never exits the hook.
place_session() {
  local tx="$1" cwd="$2"
  local facts="" edits="" scopes_file="" refs_file=""
  local project scopes reviewed cwd_key best
  local path phys probe root key
  local va sa ref parsed owner repo num meta shown file_key file_num sc first_key
  cwd_key=$(repo_key_for "$cwd")
  project=$cwd_key
  scopes=$(scope_for_dir "$cwd" 2>/dev/null || true)
  scopes=$(clean_scope "$scopes")
  reviewed=""
  first_key=""
  facts=$(mktemp "${TMPDIR:-/tmp}/vault-facts.XXXXXX") || {
    log_error flush "could not read transcript tools"
    save_session
    return 0
  }
  edits=$(mktemp "${TMPDIR:-/tmp}/vault-edits.XXXXXX") || {
    log_error flush "could not read transcript tools"
    rm -f "$facts"
    save_session
    return 0
  }
  scopes_file=$(mktemp "${TMPDIR:-/tmp}/vault-scopes.XXXXXX") || {
    log_error flush "could not read transcript tools"
    rm -f "$facts" "$edits"
    save_session
    return 0
  }
  : >"$edits"
  : >"$scopes_file"
  if ! extract_facts "$tx" "$facts" \
    || ! jq -e 'type == "object" and (.edits | type) == "array" and (.refs | type) == "array"' "$facts" >/dev/null 2>&1; then
    log_error flush "could not read transcript tools"
    rm -f "$facts" "$edits" "$scopes_file"
    save_session
    return 0
  fi

  va=$(resolve_existing "$(norm_path "$VAULT_DIR" "$cwd")")
  sa=$(resolve_existing "$(norm_path "$VAULT_STATE_DIR" "$cwd")")

  while IFS= read -r path; do
    [ -n "$path" ] || continue
    phys=$(resolve_existing "$(norm_path "$path" "$cwd")")
    if path_under "$phys" "$va" || path_under "$phys" "$sa"; then
      continue
    fi
    probe=$(nearest_dir "$phys")
    [ -n "$probe" ] || continue
    # A non-empty repo_root_for means this folder is inside a checkout.
    root=$(repo_root_for "$probe")
    [ -n "$root" ] || continue
    key=$(repo_key_for "$probe")
    printf '%s\t%s\n' "$key" "$phys" >>"$edits"
  done <<EOF
$(jq -r '.edits[]?' "$facts")
EOF

  refs_file=$(mktemp "${TMPDIR:-/tmp}/vault-refs.XXXXXX") || refs_file=""
  if [ -n "$refs_file" ]; then
    jq -r '.refs[]?' "$facts" >"$refs_file"
    while IFS= read -r ref; do
      [ -n "$ref" ] || continue
      parsed=$(parse_pr_ref "$ref") || continue
      owner=${parsed%%$'\t'*}
      parsed=${parsed#*$'\t'}
      repo=${parsed%%$'\t'*}
      num=${parsed#*$'\t'}
      meta=$(meta_for "$owner" "$repo" "$num")
      [ -n "$meta" ] || continue
      file_key=$(jq -r '.key // empty' "$meta" 2>/dev/null || true)
      file_key=$(valid_key "$file_key")
      [ -n "$file_key" ] || continue
      file_num=$(jq -r 'if (.number | type) == "number" then (.number | floor | tostring) elif (.number | type) == "string" then .number else empty end' "$meta" 2>/dev/null || true)
      shown=$(jq -r '.repo // empty' "$meta" 2>/dev/null || true)
      reviewed=$(append_csv "$reviewed" "$shown#$file_num")
      if [ -z "$first_key" ]; then
        first_key=$file_key
      fi
      if [ "$file_key" = "$first_key" ]; then
        while IFS= read -r sc; do
          sc=$(clean_scope "$sc")
          [ -n "$sc" ] && printf '%s\n' "$sc" >>"$scopes_file"
        done <<EOF
$(jq -r '.scopes[]? | select(type == "string")' "$meta" 2>/dev/null || true)
EOF
      fi
    done <"$refs_file"
    rm -f "$refs_file"
  fi

  if [ -s "$edits" ]; then
    best=$(pick_project "$edits" "$cwd_key")
    if [ -n "$best" ]; then
      project=$best
      : >"$scopes_file"
      while IFS=$'\t' read -r key path; do
        [ "$key" = "$best" ] || continue
        sc=$(scope_for_file "$path" 2>/dev/null || true)
        sc=$(clean_scope "$sc")
        [ -n "$sc" ] && printf '%s\n' "$sc" >>"$scopes_file"
      done <"$edits"
      scopes=$(sort_csv "$scopes_file")
    fi
  elif [ -n "$first_key" ]; then
    project=$first_key
    scopes=$(sort_csv "$scopes_file")
  fi

  save_session
  rm -f "$facts" "$edits" "$scopes_file"
}
