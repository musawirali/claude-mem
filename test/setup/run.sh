#!/usr/bin/env bash
# shellcheck disable=SC2015,SC2016,SC2088
# Exercises config.sh and setup.sh in a temp HOME. Nothing here touches the real vault.

set -uo pipefail

REPO=$(cd "$(dirname "$0")/../.." && pwd)
SCRIPTS=$REPO/plugin/scripts
TEMPLATE=$REPO/plugin/vault-template
PASS=0
FAIL=0

ok() { PASS=$((PASS + 1)); printf 'PASS %s\n' "$1"; }
bad() {
  FAIL=$((FAIL + 1))
  printf 'FAIL %s\n' "$1"
  if [ -n "${2:-}" ]; then
    printf '    %s\n' "$2"
  fi
}

# note <message>
# Fails the current subshell. The suite keeps going.
note() {
  printf '%s\n' "$*" >&2
  exit 1
}

mtime_of() {
  if [ ! -e "$1" ]; then
    printf 'missing\n'
    return
  fi
  if stat -f %m "$1" >/dev/null 2>&1; then
    stat -f %m "$1"
  else
    stat -c %Y "$1"
  fi
}

REAL_HOME=${HOME:-}
BEFORE_SETTINGS=$(mtime_of "$REAL_HOME/.claude/settings.json")
BEFORE_SKILLS=$(mtime_of "$REAL_HOME/.claude/skills")
BEFORE_VAULT=$(mtime_of "$REAL_HOME/.claude/vault")

_tmpbase=${TMPDIR:-/tmp}
_tmpbase=${_tmpbase%/}
ROOT=$(mktemp -d "$_tmpbase/vault-setup.XXXXXX")
HOME_DIR=$ROOT/home
STATE=$ROOT/state
CASE=$ROOT/case
TMP=$ROOT/tmp

unset VAULT_DIR VAULT_GITHUB_ORG CLAUDE_PLUGIN_ROOT
unset CLAUDE_PLUGIN_OPTION_VAULT_DIR CLAUDE_PLUGIN_OPTION_GITHUB_ORG
export HOME="$HOME_DIR"
export VAULT_STATE_DIR="$STATE"
export TMPDIR="$TMP"

# reset
# Fresh fake home, state dir, and capture dir. Clears vault env overrides.
reset() {
  rm -rf "$HOME_DIR" "$STATE" "$CASE" "$TMP"
  mkdir -p "$HOME_DIR/.claude" "$STATE" "$CASE" "$TMP"
  export HOME="$HOME_DIR"
  export VAULT_STATE_DIR="$STATE"
  export TMPDIR="$TMP"
  unset VAULT_DIR VAULT_GITHUB_ORG
  unset CLAUDE_PLUGIN_OPTION_VAULT_DIR CLAUDE_PLUGIN_OPTION_GITHUB_ORG
}

# run <command...>
# Captures stdout, stderr, and rc. rc is global to the caller.
run() {
  "$@" >"$CASE/out" 2>"$CASE/err"
  rc=$?
  return 0
}

# template_json
# Sorted template files as a JSON array, the same walk setup.sh uses.
template_json() {
  (
    cd "$TEMPLATE" || exit 1
    find . \( -type f -o -type l \) -print | LC_ALL=C sort |
      while IFS= read -r path; do
        printf '%s\n' "${path#./}"
      done
  ) | jq -Rsc 'split("\n") | map(select(length > 0))'
}

# phys <dir>
# Physical path of an existing directory.
phys() {
  (cd "$1" && /bin/pwd -P)
}

reset

# --- cloud -------------------------------------------------------------------

(
  reset
  icloud="$HOME/Library/Mobile Documents/com~apple~CloudDocs"
  mkdir -p "$icloud/notes" "$icloud/parent"
  ln -s "$icloud/notes" "$HOME/cloud-notes"
  ln -s "$icloud/parent" "$HOME/parent-link"
  run bash "$SCRIPTS/setup.sh" check "$HOME/cloud-notes"
  [ "$rc" -eq 0 ] || note "symlink check rc $rc $(cat "$CASE/err")"
  jq -e '.cloud == "iCloud Drive" and .exists == true' "$CASE/out" >/dev/null || note "icloud $(cat "$CASE/out")"
  got=$(jq -r '.physical_dir' "$CASE/out")
  want=$(phys "$icloud/notes")
  [ "$got" = "$want" ] || note "physical [$got] want [$want]"
  [ "$got" != "$HOME/cloud-notes" ] || note "physical was not resolved"
  run bash "$SCRIPTS/setup.sh" check "$HOME/parent-link/child"
  [ "$rc" -eq 0 ] || note "parent rc $rc $(cat "$CASE/err")"
  jq -e '.cloud == "iCloud Drive"' "$CASE/out" >/dev/null || note "parent cloud $(cat "$CASE/out")"
  got=$(jq -r '.physical_dir' "$CASE/out")
  want="$(phys "$icloud/parent")/child"
  [ "$got" = "$want" ] || note "parent physical [$got] want [$want]"
  # folder name under CloudStorage, expected provider
  while IFS='|' read -r name expect; do
    [ -n "$name" ] || continue
    dir="$HOME/Library/CloudStorage/$name/vault"
    mkdir -p "$dir"
    run bash "$SCRIPTS/setup.sh" check "$dir"
    [ "$rc" -eq 0 ] || note "$name rc $rc"
    jq -e --arg c "$expect" '.cloud == $c' "$CASE/out" >/dev/null || note "$name cloud $(jq -r .cloud "$CASE/out")"
    got=$(jq -r '.physical_dir' "$CASE/out")
    want=$(phys "$dir")
    [ "$got" = "$want" ] || note "$name physical [$got] want [$want]"
  done <<'EOF'
Dropbox|Dropbox
GoogleDrive-x|Google Drive
OneDrive-Personal|OneDrive
Box-Box|Box
Foo-Bar|Foo
EOF
  mkdir -p "$HOME/Dropbox/notes" "$HOME/OneDrive - Acme/docs"
  mkdir -p "$HOME/Dropbox (Personal)/v" "$HOME/Google Drive/v"
  run bash "$SCRIPTS/setup.sh" check "$HOME/Dropbox/notes"
  jq -e '.cloud == "Dropbox"' "$CASE/out" >/dev/null || note "legacy dropbox $(jq -r .cloud "$CASE/out")"
  run bash "$SCRIPTS/setup.sh" check "$HOME/OneDrive - Acme/docs"
  jq -e '.cloud == "OneDrive"' "$CASE/out" >/dev/null || note "legacy onedrive $(jq -r .cloud "$CASE/out")"
  run bash "$SCRIPTS/setup.sh" check "$HOME/Dropbox (Personal)/v"
  jq -e '.cloud == "Dropbox"' "$CASE/out" >/dev/null || note "dropbox paren $(jq -r .cloud "$CASE/out")"
  run bash "$SCRIPTS/setup.sh" check "$HOME/Google Drive/v"
  jq -e '.cloud == "Google Drive"' "$CASE/out" >/dev/null || note "google drive $(jq -r .cloud "$CASE/out")"
  [ ! -e "$STATE/config.json" ] || note "check wrote config.json"
) && ok "cloud reports iCloud, CloudStorage providers, and legacy folders" \
  || bad "cloud reports iCloud, CloudStorage providers, and legacy folders"

(
  reset
  mkdir -p "$ROOT/plain"
  run bash "$SCRIPTS/setup.sh" check "$ROOT/plain"
  [ "$rc" -eq 0 ] || note "rc $rc $(cat "$CASE/err")"
  jq -e '.cloud == null and .exists == true' "$CASE/out" >/dev/null || note "$(cat "$CASE/out")"
) && ok "a plain folder has a null cloud" || bad "a plain folder has a null cloud"

# --- paths -------------------------------------------------------------------

(
  reset
  export VAULT_DIR="$ROOT/from-env"
  jq -n --arg v "$HOME/saved notes" '{vault_dir:$v, github_org:"acme"}' >"$STATE/config.json"
  run bash "$SCRIPTS/setup.sh" check
  [ "$rc" -eq 0 ] || note "saved rc $rc $(cat "$CASE/err")"
  jq -e --arg v "$HOME/saved notes" '.source == "saved" and .vault_dir == $v' "$CASE/out" >/dev/null \
    || note "saved $(cat "$CASE/out")"
  jq -e 'has("added") | not' "$CASE/out" >/dev/null || note "check included added"
  run bash "$SCRIPTS/setup.sh" check "$ROOT/arg"
  jq -e --arg v "$ROOT/arg" '.source == "argument" and .vault_dir == $v' "$CASE/out" >/dev/null \
    || note "argument $(cat "$CASE/out")"
  unset VAULT_DIR
  rm -f "$STATE/config.json"
  run bash "$SCRIPTS/setup.sh" check
  jq -e --arg v "$HOME/.claude/vault" '.source == "default" and .vault_dir == $v' "$CASE/out" >/dev/null \
    || note "default $(cat "$CASE/out")"
  mkdir -p "$ROOT/work/nested"
  (
    cd "$ROOT/work/nested" || exit 1
    bash "$SCRIPTS/setup.sh" check "../place" >"$CASE/out" 2>"$CASE/err"
    printf '%s\n' "$?" >"$CASE/rc"
  )
  [ "$(cat "$CASE/rc")" -eq 0 ] || note "relative rc $(cat "$CASE/err")"
  jq -e --arg v "$ROOT/work/place" '.vault_dir == $v' "$CASE/out" >/dev/null \
    || note "relative $(jq -r .vault_dir "$CASE/out")"
  run bash "$SCRIPTS/setup.sh" check "$ROOT/a/../b/../vault"
  jq -e --arg v "$ROOT/vault" '.vault_dir == $v' "$CASE/out" >/dev/null \
    || note "dotdot $(jq -r .vault_dir "$CASE/out")"
  jq -e '.vault_dir | contains("..") | not' "$CASE/out" >/dev/null || note "dotdot remained"
  run bash "$SCRIPTS/setup.sh" check "$HOME/tilde-notes"
  # tilde form
  run bash "$SCRIPTS/setup.sh" check '~/tilde notes'
  jq -e --arg v "$HOME/tilde notes" '.vault_dir == $v and .source == "argument"' "$CASE/out" >/dev/null \
    || note "tilde $(jq -r .vault_dir "$CASE/out")"
  run bash "$SCRIPTS/setup.sh" check $'bad\npath'
  [ "$rc" -eq 2 ] || note "newline rc $rc"
  [ ! -s "$CASE/out" ] || note "newline wrote stdout"
) && ok "source, tilde, relative paths, and dotdot" \
  || bad "source, tilde, relative paths, and dotdot"

(
  reset
  printf 'x\n' >"$ROOT/afile"
  ln -s "$ROOT/afile" "$ROOT/afile-link"
  run bash "$SCRIPTS/setup.sh" check "$ROOT/afile"
  [ "$rc" -eq 2 ] || note "file rc $rc"
  [ ! -s "$CASE/out" ] || note "file stdout"
  run bash "$SCRIPTS/setup.sh" check "$ROOT/afile-link"
  [ "$rc" -eq 2 ] || note "symlink-file rc $rc"
  grep -q x "$ROOT/afile" || note "file was modified"
  mkdir -p "$ROOT/state-extra" "$STATE/nested"
  ln -s "$STATE" "$ROOT/state-link"
  ln -s "$STATE/nested" "$ROOT/nested-link"
  ln -s "$ROOT" "$ROOT/root-link"
  for path in "$STATE" "$STATE/nested" "$ROOT/state-link" "$ROOT/nested-link" "$ROOT" "$ROOT/root-link" /; do
    run bash "$SCRIPTS/setup.sh" check "$path"
    [ "$rc" -eq 2 ] || note "expected reject $path rc $rc $(cat "$CASE/err")"
    [ ! -s "$CASE/out" ] || note "stdout for $path"
  done
  run bash "$SCRIPTS/setup.sh" check "$ROOT/state-extra"
  [ "$rc" -eq 0 ] || note "near-prefix rejected rc $rc $(cat "$CASE/err")"
) && ok "rejects a file and a vault that overlaps the state dir" \
  || bad "rejects a file and a vault that overlaps the state dir"

# --- template copy -----------------------------------------------------------

(
  reset
  vault="$ROOT/vault"
  run bash "$SCRIPTS/setup.sh" check "$vault"
  [ "$rc" -eq 0 ] || note "check rc $rc $(cat "$CASE/err")"
  jq -e '.exists == false' "$CASE/out" >/dev/null || note "exists"
  want=$(template_json)
  [ "$(jq 'length' <<<"$want")" -ge 9 ] || note "template list short"
  got=$(jq -c '.missing' "$CASE/out")
  [ "$got" = "$want" ] || note "missing $got want $want"
  mkdir -p "$vault"
  printf 'custom index\n' >"$vault/index.md"
  ln -s index.md "$vault/MEMORY.md"
  run bash "$SCRIPTS/setup.sh" vault "$vault"
  [ "$rc" -eq 0 ] || note "vault rc $rc $(cat "$CASE/err")"
  jq -e '.source == "argument" and .exists == true and .missing == []' "$CASE/out" >/dev/null \
    || note "after $(cat "$CASE/out")"
  jq -e --arg v "$vault" '.vault_dir == $v' "$CASE/out" >/dev/null || note "saved path"
  jq -e '(.added | index("index.md")) == null and (.added | index("MEMORY.md")) == null' "$CASE/out" >/dev/null \
    || note "added overwrote $(jq -c .added "$CASE/out")"
  [ "$(cat "$vault/index.md")" = "custom index" ] || note "index overwritten"
  [ "$(readlink "$vault/MEMORY.md")" = "index.md" ] || note "symlink overwritten"
  [ -f "$vault/00-Inbox/index.md" ] || note "did not copy nested file"
  [ -f "$vault/10-Daily/.gitkeep" ] || note "did not copy gitkeep"
  jq -e --arg v "$vault" '.vault_dir == $v' "$STATE/config.json" >/dev/null || note "config not saved"
  added=$(jq -c '.added' "$CASE/out")
  [ "$added" != "[]" ] || note "added nothing"
  printf 'edited\n' >"$vault/CLAUDE.md"
  run bash "$SCRIPTS/setup.sh" vault "$vault"
  [ "$rc" -eq 0 ] || note "second rc $rc"
  jq -e '.added == []' "$CASE/out" >/dev/null || note "second added $(jq -c .added "$CASE/out")"
  [ "$(cat "$vault/CLAUDE.md")" = "edited" ] || note "second run overwrote CLAUDE.md"
  jq -n '{extra:{ok:true}, github_org:"acme"}' >"$STATE/config.json"
  run bash "$SCRIPTS/setup.sh" vault "$ROOT/other-vault"
  jq -e --arg v "$ROOT/other-vault" '.extra.ok == true and .github_org == "acme" and .vault_dir == $v' \
    "$STATE/config.json" >/dev/null || note "config keys $(cat "$STATE/config.json")"
) && ok "vault copies only missing files and saves vault_dir" \
  || bad "vault copies only missing files and saves vault_dir"

# --- old hooks ---------------------------------------------------------------

(
  reset
  vault="$ROOT/vault"
  mkdir -p "$vault"
  cat >"$HOME/.claude/settings.json" <<'EOF'
{
  "model": "haiku",
  "extra": {"a": 1},
  "hooks": {
    "SessionStart": [
      {
        "matcher": "startup",
        "hooks": [
          {"type": "command", "command": "bash ~/.claude/hooks/vault-session-start.sh"},
          {"type": "command", "command": "echo keep-me", "timeout": 3}
        ]
      },
      {
        "matcher": "resume",
        "hooks": [
          {"type": "command", "command": "bash ~/.claude/hooks/vault-stop.sh", "timeout": 5}
        ]
      }
    ],
    "Stop": [
      {"hooks": [{"type": "command", "command": "/bin/bash /Users/ada/.claude/hooks/vault-flush.sh"}]}
    ],
    "Notification": [
      {
        "hooks": [
          {"type": "command", "command": "aws-vault exec x"},
          {"type": "prompt", "prompt": "hello"}
        ]
      }
    ]
  }
}
EOF
  run bash "$SCRIPTS/setup.sh" check "$vault"
  [ "$rc" -eq 0 ] || note "check rc $rc $(cat "$CASE/err")"
  jq -e '.old_hooks | length == 3' "$CASE/out" >/dev/null || note "list $(jq -c .old_hooks "$CASE/out")"
  jq -e '.old_hooks[0].command == "bash ~/.claude/hooks/vault-session-start.sh"' "$CASE/out" >/dev/null \
    || note "first hook"
  jq -e '[.old_hooks[].command] | index("aws-vault exec x") == null' "$CASE/out" >/dev/null \
    || note "aws-vault matched"
  cp "$CASE/out" "$CASE/check.json"
  cp "$HOME/.claude/settings.json" "$CASE/before.json"
  run bash "$SCRIPTS/setup.sh" old-hooks remove
  [ "$rc" -eq 0 ] || note "remove rc $rc $(cat "$CASE/err")"
  jq -e --slurpfile c "$CASE/check.json" '.removed == $c[0].old_hooks' "$CASE/out" >/dev/null \
    || note "removed $(jq -c .removed "$CASE/out")"
  backup=$(jq -r '.backup' "$CASE/out")
  [ -f "$backup" ] || note "backup missing"
  cmp -s "$backup" "$CASE/before.json" || note "backup is not the original"
  cat >"$CASE/want.json" <<'EOF'
{
  "model": "haiku",
  "extra": {"a": 1},
  "hooks": {
    "SessionStart": [
      {
        "matcher": "startup",
        "hooks": [
          {"type": "command", "command": "echo keep-me", "timeout": 3}
        ]
      }
    ],
    "Notification": [
      {
        "hooks": [
          {"type": "command", "command": "aws-vault exec x"},
          {"type": "prompt", "prompt": "hello"}
        ]
      }
    ]
  }
}
EOF
  jq -S . "$HOME/.claude/settings.json" >"$CASE/got.json"
  jq -S . "$CASE/want.json" >"$CASE/want-sorted.json"
  cmp -s "$CASE/got.json" "$CASE/want-sorted.json" || note "settings $(cat "$CASE/got.json")"
  sum=$(cksum "$HOME/.claude/settings.json")
  run bash "$SCRIPTS/setup.sh" old-hooks remove
  [ "$rc" -eq 0 ] || note "second rc $rc"
  jq -e '.removed == [] and .backup == null' "$CASE/out" >/dev/null || note "second $(cat "$CASE/out")"
  [ "$(cksum "$HOME/.claude/settings.json")" = "$sum" ] || note "second run rewrote settings"
  n=$(find "$HOME/.claude" -name 'settings.json.vault-backup-*' | wc -l | awk '{print $1}')
  [ "$n" -eq 1 ] || note "backup count $n"
  printf '%s\n' '{"theme":"x","hooks":{"Stop":[{"hooks":[{"type":"command","command":"vault-a.sh"}]}]}}' \
    >"$HOME/.claude/settings.json"
  run bash "$SCRIPTS/setup.sh" old-hooks remove
  [ "$rc" -eq 0 ] || note "empty rc $rc $(cat "$CASE/err")"
  jq -e '.theme == "x" and .hooks == {}' "$HOME/.claude/settings.json" >/dev/null \
    || note "empty hooks $(cat "$HOME/.claude/settings.json")"
) && ok "old hooks are listed, removed once, and other settings stay" \
  || bad "old hooks are listed, removed once, and other settings stay"

(
  reset
  printf '[]\n' >"$HOME/.claude/settings.json"
  sum=$(cksum "$HOME/.claude/settings.json")
  run bash "$SCRIPTS/setup.sh" check "$ROOT/vault"
  [ "$rc" -eq 2 ] || note "array rc $rc"
  [ "$(cksum "$HOME/.claude/settings.json")" = "$sum" ] || note "array file changed"
  printf 'not json\n' >"$HOME/.claude/settings.json"
  sum=$(cksum "$HOME/.claude/settings.json")
  run bash "$SCRIPTS/setup.sh" old-hooks remove
  [ "$rc" -eq 2 ] || note "invalid rc $rc"
  [ "$(cksum "$HOME/.claude/settings.json")" = "$sum" ] || note "invalid file changed"
  [ ! -s "$CASE/out" ] || note "invalid stdout"
  find "$HOME/.claude" -name 'settings.json.vault-backup-*' | grep -q . && note "backup of invalid file"
  rm -f "$HOME/.claude/settings.json"
  run bash "$SCRIPTS/setup.sh" check "$ROOT/vault"
  [ "$rc" -eq 0 ] || note "missing rc $rc $(cat "$CASE/err")"
  jq -e '.old_hooks == []' "$CASE/out" >/dev/null || note "missing hooks $(cat "$CASE/out")"
  run bash "$SCRIPTS/setup.sh" old-hooks remove
  jq -e '.removed == [] and .backup == null' "$CASE/out" >/dev/null || note "missing remove"
  [ ! -e "$HOME/.claude/settings.json" ] || note "remove created settings"
) && ok "invalid settings exit 2 and a missing file yields no hooks" \
  || bad "invalid settings exit 2 and a missing file yields no hooks"

# --- old skills --------------------------------------------------------------

(
  reset
  mkdir -p "$HOME/.claude/skills/pr-brief" "$HOME/.claude/skills/setup" "$HOME/.claude/commands"
  printf 'uses harvest.mjs\n' >"$HOME/.claude/skills/pr-brief/SKILL.md"
  printf 'how to brew tea\n' >"$HOME/.claude/skills/setup/SKILL.md"
  printf 'the Vault holds notes\n' >"$HOME/.claude/commands/pr-queue.md"
  printf 'tea\n' >"$HOME/.claude/commands/setup.md"
  mkdir -p "$ROOT/vault"
  run bash "$SCRIPTS/setup.sh" check "$ROOT/vault"
  [ "$rc" -eq 0 ] || note "check rc $rc $(cat "$CASE/err")"
  jq -e --arg a "$HOME/.claude/skills/pr-brief" --arg b "$HOME/.claude/commands/pr-queue.md" \
    '.old_skills == [$a, $b]' "$CASE/out" >/dev/null || note "skills $(jq -c .old_skills "$CASE/out")"
  run bash "$SCRIPTS/setup.sh" old-skills move
  [ "$rc" -eq 0 ] || note "move rc $rc $(cat "$CASE/err")"
  [ ! -e "$HOME/.claude/skills/pr-brief" ] || note "skill dir remains"
  [ ! -e "$HOME/.claude/commands/pr-queue.md" ] || note "command remains"
  [ -f "$HOME/.claude/skills/setup/SKILL.md" ] || note "personal skill moved"
  [ -f "$HOME/.claude/commands/setup.md" ] || note "personal command moved"
  skill=$(find "$STATE/old-skills" -type d -name pr-brief)
  cmd=$(find "$STATE/old-skills" -type f -name 'pr-queue.md')
  [ -f "$skill/SKILL.md" ] || note "moved skill missing"
  grep -q harvest.mjs "$skill/SKILL.md" || note "skill body lost"
  [ -n "$cmd" ] || note "moved command missing"
  jq -e --arg from "$HOME/.claude/skills/pr-brief" '.moved | any(.from == $from)' "$CASE/out" >/dev/null \
    || note "moved $(cat "$CASE/out")"
  jq -e --arg from "$HOME/.claude/commands/pr-queue.md" '.moved | any(.from == $from and (.to | endswith("commands/pr-queue.md")))' \
    "$CASE/out" >/dev/null || note "command to"
) && ok "old skills that mention the plugin are moved aside" \
  || bad "old skills that mention the plugin are moved aside"

# --- allow -------------------------------------------------------------------

(
  reset
  mkdir -p "$HOME/real notes"
  ln -s "$HOME/real notes" "$HOME/link notes"
  jq -n --arg v "$HOME/link notes" '{vault_dir:$v}' >"$STATE/config.json"
  rm -f "$HOME/.claude/settings.json"
  run bash "$SCRIPTS/setup.sh" allow code
  [ "$rc" -eq 0 ] || note "code rc $rc $(cat "$CASE/err")"
  jq -e '.backup == null and (.added | length) >= 1' "$CASE/out" >/dev/null || note "code $(cat "$CASE/out")"
  jq -e '[.added[] | select(startswith("Edit("))] | length == 0' "$CASE/out" >/dev/null \
    || note "code added an edit rule"
  jq -e '.permissions.allow | type == "array"' "$HOME/.claude/settings.json" >/dev/null || note "settings not created"
  # code path is outside the fake home, so the rule uses the // form
  code_path="$STATE/code"
  jq -e --arg r "Read(/${code_path}/**)" '.added | index($r) != null' "$CASE/out" >/dev/null \
    || note "code rule $(jq -c .added "$CASE/out")"
  mkdir -p "$ROOT/code-real"
  ln -s "$ROOT/code-real" "$STATE/code"
  rm -f "$HOME/.claude/settings.json"
  run bash "$SCRIPTS/setup.sh" allow code
  code_phys=$(cd "$ROOT/code-real" && /bin/pwd -P)
  jq -e --arg a "Read(/${STATE}/code/**)" --arg b "Read(/${code_phys}/**)" \
    '.added | index($a) != null and index($b) != null and length == 2' "$CASE/out" >/dev/null \
    || note "two code rules $(jq -c .added "$CASE/out")"
  jq -n '{
    statusLine: "keep",
    permissions: {deny: ["Bash(rm)"], allow: ["Read(~/link notes/**)"], defaultMode: "x"}
  }' >"$HOME/.claude/settings.json"
  cp "$HOME/.claude/settings.json" "$CASE/before.json"
  run bash "$SCRIPTS/setup.sh" allow vault
  [ "$rc" -eq 0 ] || note "vault rc $rc $(cat "$CASE/err")"
  jq -e --arg b "Edit(~/link notes/**)" \
    --arg c "Read(~/real notes/**)" --arg d "Edit(~/real notes/**)" \
    '.added == [$b, $c, $d]' "$CASE/out" >/dev/null \
    || note "vault added $(jq -c .added "$CASE/out")"
  # Read of the given path was already present, so it is not in added.
  jq -e '.added | index("Read(~/link notes/**)") == null' "$CASE/out" >/dev/null || note "duplicate read added"
  backup=$(jq -r '.backup' "$CASE/out")
  [ -f "$backup" ] || note "no backup"
  cmp -s "$backup" "$CASE/before.json" || note "backup differs"
  jq -e '.statusLine == "keep" and .permissions.deny == ["Bash(rm)"] and .permissions.defaultMode == "x"' \
    "$HOME/.claude/settings.json" >/dev/null || note "lost keys $(cat "$HOME/.claude/settings.json")"
  jq -e '[.permissions.allow[] | select(. == "Read(~/link notes/**)")] | length == 1' \
    "$HOME/.claude/settings.json" >/dev/null || note "rule duplicated"
  sum=$(cksum "$HOME/.claude/settings.json")
  run bash "$SCRIPTS/setup.sh" allow vault
  [ "$rc" -eq 0 ] || note "second rc $rc"
  jq -e '.added == [] and .backup == null' "$CASE/out" >/dev/null || note "second $(cat "$CASE/out")"
  [ "$(cksum "$HOME/.claude/settings.json")" = "$sum" ] || note "second allow rewrote settings"
) && ok "allow adds vault and code rules once and keeps other keys" \
  || bad "allow adds vault and code rules once and keeps other keys"

# --- config.sh and lib.sh ----------------------------------------------------

(
  reset
  run bash "$SCRIPTS/config.sh"
  [ "$rc" -eq 0 ] || note "print rc $rc $(cat "$CASE/err")"
  jq -e --arg v "$HOME/.claude/vault" --arg s "$STATE" --arg f "$STATE/config.json" \
    '.vault_dir == $v and .github_org == "" and .state_dir == $s and .config_file == $f' \
    "$CASE/out" >/dev/null || note "print $(cat "$CASE/out")"
  (
    cd "$ROOT" || exit 1
    bash "$SCRIPTS/config.sh" set vault_dir "work/../notes" >"$CASE/out" 2>"$CASE/err"
    printf '%s\n' "$?" >"$CASE/rc"
  )
  [ "$(cat "$CASE/rc")" -eq 0 ] || note "set relative $(cat "$CASE/err")"
  jq -e --arg v "$ROOT/notes" '.vault_dir == $v' "$STATE/config.json" >/dev/null \
    || note "saved $(cat "$STATE/config.json")"
  run bash "$SCRIPTS/config.sh" set vault_dir '~/acme notes'
  jq -e --arg v "$HOME/acme notes" '.vault_dir == $v' "$CASE/out" >/dev/null \
    || note "tilde set $(cat "$CASE/out")"
  jq -n '{extra:{ok:true}, note:"keep", github_org:"acme"}' >"$STATE/config.json"
  run bash "$SCRIPTS/config.sh" set vault_dir "$ROOT/v"
  jq -e --arg v "$ROOT/v" '.extra.ok == true and .note == "keep" and .github_org == "acme" and .vault_dir == $v' \
    "$STATE/config.json" >/dev/null || note "kept $(cat "$STATE/config.json")"
  run bash "$SCRIPTS/config.sh" set github_org acme
  jq -e '.github_org == "acme"' "$CASE/out" >/dev/null || note "org $(cat "$CASE/out")"
  org39=$(printf '%39s' '' | tr ' ' 'a')
  run bash "$SCRIPTS/config.sh" set github_org "$org39"
  [ "$rc" -eq 0 ] || note "39 rc $rc"
  run bash "$SCRIPTS/config.sh" set github_org '*'
  [ "$rc" -eq 0 ] || note "star rc $rc $(cat "$CASE/err")"
  jq -e --arg v "$ROOT/v" '.github_org == "" and .vault_dir == $v and .note == "keep"' "$STATE/config.json" >/dev/null \
    || note "star file $(cat "$STATE/config.json")"
  sum=$(cksum "$STATE/config.json")
  run bash "$SCRIPTS/config.sh" set github_org 'bad org'
  [ "$rc" -eq 2 ] || note "bad org rc $rc"
  [ "$(cksum "$STATE/config.json")" = "$sum" ] || note "bad org wrote"
  org40=$(printf '%40s' '' | tr ' ' 'a')
  run bash "$SCRIPTS/config.sh" set github_org "$org40"
  [ "$rc" -eq 2 ] || note "40 rc $rc"
  run bash "$SCRIPTS/config.sh" set github_org -no
  [ "$rc" -eq 2 ] || note "hyphen rc $rc"
  [ "$(cksum "$STATE/config.json")" = "$sum" ] || note "invalid org wrote"
  run bash "$SCRIPTS/config.sh" set vault_dir $'bad\npath'
  [ "$rc" -eq 2 ] || note "newline rc $rc"
  printf '[]\n' >"$STATE/config.json"
  sum=$(cksum "$STATE/config.json")
  run bash "$SCRIPTS/config.sh" set vault_dir "$ROOT/v"
  [ "$rc" -eq 2 ] || note "array rc $rc $(cat "$CASE/err")"
  [ "$(cksum "$STATE/config.json")" = "$sum" ] || note "array overwritten"
  grep -F -q "$STATE/config.json" "$CASE/err" || note "error did not name the file"
  printf '5\n' >"$STATE/config.json"
  sum=$(cksum "$STATE/config.json")
  run bash "$SCRIPTS/config.sh" set github_org acme
  [ "$rc" -eq 2 ] || note "number rc $rc"
  [ "$(cksum "$STATE/config.json")" = "$sum" ] || note "number overwritten"
) && ok "config.sh prints, sets, and refuses a non-object file" \
  || bad "config.sh prints, sets, and refuses a non-object file"

(
  reset
  # Plugin options must not count. Both env vars unset, no file: defaults.
  export CLAUDE_PLUGIN_OPTION_VAULT_DIR=/plugin/vault
  export CLAUDE_PLUGIN_OPTION_GITHUB_ORG=plugin-org
  env -u VAULT_DIR -u VAULT_GITHUB_ORG bash -c '
    set -uo pipefail
    # shellcheck source=../../plugin/scripts/lib.sh
    . "$1"
    printf "%s\n" "$VAULT_DIR"
    printf "%s\n" "$VAULT_GITHUB_ORG"
  ' bash "$SCRIPTS/lib.sh" >"$CASE/out"
  got_dir=$(sed -n '1p' "$CASE/out")
  got_org=$(sed -n '2p' "$CASE/out")
  [ "$got_dir" = "$HOME/.claude/vault" ] || note "default dir [$got_dir]"
  [ -z "$got_org" ] || note "default org [$got_org]"
  jq -n --arg v "$ROOT/from-file" '{vault_dir:$v, github_org:"from-file", extra:1}' >"$STATE/config.json"
  env -u VAULT_DIR -u VAULT_GITHUB_ORG bash -c '
    set -uo pipefail
    . "$1"
    printf "%s\n" "$VAULT_DIR"
    printf "%s\n" "$VAULT_GITHUB_ORG"
  ' bash "$SCRIPTS/lib.sh" >"$CASE/out"
  [ "$(sed -n '1p' "$CASE/out")" = "$ROOT/from-file" ] || note "config dir"
  [ "$(sed -n '2p' "$CASE/out")" = "from-file" ] || note "config org"
  jq -n '{vault_dir:"~/from-tilde", github_org:""}' >"$STATE/config.json"
  env -u VAULT_DIR -u VAULT_GITHUB_ORG bash -c '
    set -uo pipefail
    . "$1"
    printf "%s\n" "$VAULT_DIR"
    printf "[%s]\n" "$VAULT_GITHUB_ORG"
  ' bash "$SCRIPTS/lib.sh" >"$CASE/out"
  [ "$(sed -n '1p' "$CASE/out")" = "$HOME/from-tilde" ] || note "tilde $(sed -n '1p' "$CASE/out")"
  [ "$(sed -n '2p' "$CASE/out")" = "[]" ] || note "empty key $(sed -n '2p' "$CASE/out")"
  jq -n '{vault_dir:"~/from-tilde", github_org:"kept-org"}' >"$STATE/config.json"
  env -u VAULT_GITHUB_ORG VAULT_DIR="$ROOT/from-env" bash -c '
    set -uo pipefail
    . "$1"
    printf "%s\n" "$VAULT_DIR"
    printf "%s\n" "$VAULT_GITHUB_ORG"
  ' bash "$SCRIPTS/lib.sh" >"$CASE/out"
  [ "$(sed -n '1p' "$CASE/out")" = "$ROOT/from-env" ] || note "env dir"
  [ "$(sed -n '2p' "$CASE/out")" = "kept-org" ] || note "unset org dropped the saved org"
  # empty org is set, so it wins over a non-empty config org; vault still comes from the file
  jq -n --arg v "$ROOT/from-file" '{vault_dir:$v, github_org:"from-file"}' >"$STATE/config.json"
  env -u VAULT_DIR VAULT_GITHUB_ORG= bash -c '
    set -uo pipefail
    . "$1"
    printf "%s\n" "$VAULT_DIR"
    printf "[%s]\n" "$VAULT_GITHUB_ORG"
  ' bash "$SCRIPTS/lib.sh" >"$CASE/out"
  [ "$(sed -n '1p' "$CASE/out")" = "$ROOT/from-file" ] || note "file dir with empty org env"
  [ "$(sed -n '2p' "$CASE/out")" = "[]" ] || note "empty env org $(sed -n '2p' "$CASE/out")"
  rm -f "$STATE/vault.log"
  printf '[]\n' >"$STATE/config.json"
  env -u VAULT_DIR -u VAULT_GITHUB_ORG bash -c '
    set -uo pipefail
    . "$1"
    printf "%s\n" "$VAULT_DIR"
    printf "[%s]\n" "$VAULT_GITHUB_ORG"
  ' bash "$SCRIPTS/lib.sh" >"$CASE/out"
  [ "$(sed -n '1p' "$CASE/out")" = "$HOME/.claude/vault" ] || note "bad dir"
  [ "$(sed -n '2p' "$CASE/out")" = "[]" ] || note "bad org"
  n=$(grep -c 'ERROR' "$STATE/vault.log" || true)
  [ "$n" -eq 1 ] || note "error count $n $(cat "$STATE/vault.log")"
  grep -F -q "$STATE/config.json" "$STATE/vault.log" || note "error did not name the file"
  rm -f "$STATE/vault.log"
  printf '%s\n' '{"vault_dir":1,"github_org":"acme"}' >"$STATE/config.json"
  env -u VAULT_DIR -u VAULT_GITHUB_ORG bash -c '
    set -uo pipefail
    . "$1"
    printf "%s\n" "$VAULT_DIR"
    printf "[%s]\n" "$VAULT_GITHUB_ORG"
  ' bash "$SCRIPTS/lib.sh" >"$CASE/out"
  [ "$(sed -n '1p' "$CASE/out")" = "$HOME/.claude/vault" ] || note "nonstring dir"
  [ "$(sed -n '2p' "$CASE/out")" = "[]" ] || note "nonstring kept org"
  n=$(grep -c 'ERROR' "$STATE/vault.log" || true)
  [ "$n" -eq 1 ] || note "nonstring error count $n"
  rm -f "$STATE/vault.log"
  printf '[]\n' >"$STATE/config.json"
  env VAULT_DIR="$ROOT/from-env" VAULT_GITHUB_ORG=from-env bash -c '
    set -uo pipefail
    . "$1"
    printf "%s\n" "$VAULT_DIR"
    printf "%s\n" "$VAULT_GITHUB_ORG"
  ' bash "$SCRIPTS/lib.sh" >"$CASE/out"
  [ "$(sed -n '1p' "$CASE/out")" = "$ROOT/from-env" ] || note "env did not win"
  [ "$(sed -n '2p' "$CASE/out")" = "from-env" ] || note "env org"
  if [ -f "$STATE/vault.log" ] && grep -q 'ERROR' "$STATE/vault.log"; then
    note "read config.json though env was complete"
  fi
) && ok "lib.sh uses env, then config.json, then defaults" \
  || bad "lib.sh uses env, then config.json, then defaults"

# A hook entry that is not an object must not break check's JSON.
(
  reset
  mkdir -p "$ROOT/vault"
  printf '%s\n' '{"hooks":{"Stop":["not-an-object"]}}' >"$HOME/.claude/settings.json"
  run bash "$SCRIPTS/setup.sh" check "$ROOT/vault"
  [ "$rc" -eq 0 ] || note "check rc $rc $(cat "$CASE/err")"
  jq -e '.old_hooks == []' "$CASE/out" >/dev/null || note "hooks $(cat "$CASE/out") err $(cat "$CASE/err")"
  run bash "$SCRIPTS/setup.sh" old-hooks remove
  [ "$rc" -eq 0 ] || note "remove rc $rc $(cat "$CASE/err")"
  jq -e '.removed == []' "$CASE/out" >/dev/null || note "removed $(cat "$CASE/out")"
  jq -e '.hooks.Stop == ["not-an-object"]' "$HOME/.claude/settings.json" >/dev/null \
    || note "item lost $(cat "$HOME/.claude/settings.json")"
) && ok "a non-object hook entry is ignored" \
  || bad "a non-object hook entry is ignored"

# A symlink outside home that points inside home still gets its own rule.
(
  reset
  mkdir -p "$HOME/vault-real"
  ln -s "$HOME/vault-real" "$ROOT/opt-notes"
  jq -n --arg v "$ROOT/opt-notes" '{vault_dir:$v}' >"$STATE/config.json"
  rm -f "$HOME/.claude/settings.json"
  run bash "$SCRIPTS/setup.sh" allow vault
  [ "$rc" -eq 0 ] || note "rc $rc $(cat "$CASE/err")"
  given="Read(/${ROOT}/opt-notes/**)"
  given_edit="Edit(/${ROOT}/opt-notes/**)"
  jq -e --arg a "$given" --arg b "$given_edit" \
    '.added | index($a) != null and index($b) != null' "$CASE/out" >/dev/null \
    || note "given path missing $(jq -c .added "$CASE/out")"
  jq -e '[.added[] | select(test("vault-real"))] | length == 2' "$CASE/out" >/dev/null \
    || note "physical path missing $(jq -c .added "$CASE/out")"
) && ok "an external symlink into home keeps both vault rules" \
  || bad "an external symlink into home keeps both vault rules"

# Corrupt config or settings is rejected before the vault is created.
(
  reset
  printf '[]\n' >"$STATE/config.json"
  run bash "$SCRIPTS/setup.sh" vault "$ROOT/new-vault"
  [ "$rc" -eq 2 ] || note "config rc $rc"
  [ ! -d "$ROOT/new-vault" ] || note "vault created before config was rejected"
  rm -f "$STATE/config.json"
  printf '[]\n' >"$HOME/.claude/settings.json"
  run bash "$SCRIPTS/setup.sh" vault "$ROOT/settings-vault"
  [ "$rc" -eq 2 ] || note "settings rc $rc $(cat "$CASE/err")"
  [ ! -d "$ROOT/settings-vault" ] || note "vault created before settings was rejected"
  [ ! -e "$STATE/config.json" ] || note "config written before settings was rejected"
) && ok "vault refuses bad config and settings before creating files" \
  || bad "vault refuses bad config and settings before creating files"

# Two JSON values, or trailing junk, are not a config object.
(
  reset
  printf '%s\n' '{}' '{}' >"$STATE/config.json"
  sum=$(cksum "$STATE/config.json")
  run bash "$SCRIPTS/config.sh" set github_org acme
  [ "$rc" -eq 2 ] || note "two objects rc $rc $(cat "$CASE/out")"
  [ "$(cksum "$STATE/config.json")" = "$sum" ] || note "two objects were rewritten"
  printf '%s\n' '{"vault_dir":"'"$ROOT/from-file"'"} trailing' >"$STATE/config.json"
  env -u VAULT_DIR -u VAULT_GITHUB_ORG bash -c '
    set -uo pipefail
    . "$1"
    printf "%s\n" "$VAULT_DIR"
  ' bash "$SCRIPTS/lib.sh" >"$CASE/out"
  [ "$(sed -n '1p' "$CASE/out")" = "$HOME/.claude/vault" ] || note "junk dir $(sed -n '1p' "$CASE/out")"
  printf '%s\n' '{}' '{}' >"$HOME/.claude/settings.json"
  sum=$(cksum "$HOME/.claude/settings.json")
  run bash "$SCRIPTS/setup.sh" check "$ROOT/vault"
  [ "$rc" -eq 2 ] || note "settings rc $rc"
  [ "$(cksum "$HOME/.claude/settings.json")" = "$sum" ] || note "settings rewritten"
) && ok "multi-document JSON is rejected" \
  || bad "multi-document JSON is rejected"

# ".." in a missing prefix of the state dir still overlaps the vault.
(
  reset
  mkdir -p "$STATE"
  export VAULT_STATE_DIR="$ROOT/missing/../state"
  run bash "$SCRIPTS/setup.sh" check "$STATE"
  [ "$rc" -eq 2 ] || note "rc $rc $(cat "$CASE/out") $(cat "$CASE/err")"
) && ok "a state dir with dotdot in a missing prefix overlaps" \
  || bad "a state dir with dotdot in a missing prefix overlaps"

# An empty event that was already empty stays. One emptied by removal goes.
(
  reset
  jq -n '{
    keep: 1,
    hooks: {
      Stop: [
        {matcher: "", hooks: [{type: "command", command: "bash ~/.claude/hooks/vault-stop.sh"}]},
        {matcher: "Edit", hooks: []}
      ],
      PreToolUse: []
    }
  }' >"$HOME/.claude/settings.json"
  run bash "$SCRIPTS/setup.sh" old-hooks remove
  [ "$rc" -eq 0 ] || note "rc $rc $(cat "$CASE/err")"
  jq -e '.keep == 1 and .hooks.PreToolUse == []' "$HOME/.claude/settings.json" >/dev/null \
    || note "empty event dropped $(cat "$HOME/.claude/settings.json")"
  jq -e '.hooks.Stop == [{matcher: "Edit", hooks: []}]' "$HOME/.claude/settings.json" >/dev/null \
    || note "empty group dropped $(jq -c .hooks "$HOME/.claude/settings.json")"
) && ok "pre-existing empty hook groups stay" \
  || bad "pre-existing empty hook groups stay"

# A symlinked settings file stays a symlink. The target is what changes.
(
  reset
  mkdir -p "$ROOT/dotfiles"
  printf '%s\n' '{"keep":true}' >"$ROOT/dotfiles/settings.json"
  ln -s "$ROOT/dotfiles/settings.json" "$HOME/.claude/settings.json"
  mkdir -p "$ROOT/vault"
  jq -n --arg v "$ROOT/vault" '{vault_dir:$v}' >"$STATE/config.json"
  run bash "$SCRIPTS/setup.sh" allow vault
  [ "$rc" -eq 0 ] || note "rc $rc $(cat "$CASE/err")"
  [ -L "$HOME/.claude/settings.json" ] || note "symlink replaced"
  [ "$(readlink "$HOME/.claude/settings.json")" = "$ROOT/dotfiles/settings.json" ] || note "link retargeted"
  jq -e '.keep == true and (.permissions.allow | length) >= 1' "$ROOT/dotfiles/settings.json" >/dev/null \
    || note "target $(cat "$ROOT/dotfiles/settings.json")"
) && ok "a symlinked settings file is updated in place" \
  || bad "a symlinked settings file is updated in place"

# A trailing slash on HOME does not double the slash in old skill paths.
(
  reset
  mkdir -p "$HOME/.claude/skills/pr-brief"
  printf '%s\n' 'mentions vault' >"$HOME/.claude/skills/pr-brief/SKILL.md"
  HOME="${HOME_DIR}/" run bash "$SCRIPTS/setup.sh" check "$ROOT/vault"
  [ "$rc" -eq 0 ] || note "rc $rc $(cat "$CASE/err")"
  jq -e --arg p "$HOME_DIR/.claude/skills/pr-brief" '.old_skills == [$p]' "$CASE/out" >/dev/null \
    || note "skills $(jq -c .old_skills "$CASE/out")"
) && ok "a trailing slash on HOME is not copied into skill paths" \
  || bad "a trailing slash on HOME is not copied into skill paths"

# An org with a non-ASCII letter is not a GitHub owner.
(
  reset
  run bash "$SCRIPTS/config.sh" set github_org 'café'
  [ "$rc" -eq 2 ] || note "rc $rc $(cat "$CASE/out")"
  [ ! -e "$STATE/config.json" ] || note "cafe org was saved"
) && ok "a non-ASCII github org is rejected" \
  || bad "a non-ASCII github org is rejected"

# --- real home untouched -----------------------------------------------------

after_settings=$(mtime_of "$REAL_HOME/.claude/settings.json")
after_skills=$(mtime_of "$REAL_HOME/.claude/skills")
after_vault=$(mtime_of "$REAL_HOME/.claude/vault")
if [ "$BEFORE_SETTINGS" = "$after_settings" ] && [ "$BEFORE_SKILLS" = "$after_skills" ] && [ "$BEFORE_VAULT" = "$after_vault" ]; then
  ok "real ~/.claude settings, skills, and vault were not touched"
else
  bad "real ~/.claude settings, skills, and vault were not touched" \
    "settings $BEFORE_SETTINGS->$after_settings skills $BEFORE_SKILLS->$after_skills vault $BEFORE_VAULT->$after_vault"
fi

rm -rf "$ROOT"

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
if [ "$FAIL" -ne 0 ]; then
  exit 1
fi
exit 0
