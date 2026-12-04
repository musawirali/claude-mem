#!/usr/bin/env bash
# shellcheck disable=SC2015,SC2016,SC2031
# Exercises the vault hooks in a temp HOME, vault, and state dir.
# Fakes stand in for claude and harvest.mjs. Nothing here touches the real vault.

set -uo pipefail

REPO=$(cd "$(dirname "$0")/../.." && pwd)
SCRIPTS=$REPO/plugin/scripts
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

_tmpbase=${TMPDIR:-/tmp}
_tmpbase=${_tmpbase%/}
ROOT=$(mktemp -d "$_tmpbase/vault-hooks.XXXXXX")
HOME_DIR=$ROOT/home
VAULT=$ROOT/vault
STATE=$ROOT/state
RECORD=$ROOT/record
BIN=$ROOT/bin
PLUGIN=$ROOT/plugin
CASE_TMP=$ROOT/casetmp
HARVEST_LOG=$ROOT/harvest.log
REAL_HOME=${HOME:-}
REAL_CLAUDE=$(command -v claude || true)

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

BEFORE_SETTINGS=$(mtime_of "$REAL_HOME/.claude/settings.json")
BEFORE_HOOKS=$(mtime_of "$REAL_HOME/.claude/hooks")
BEFORE_VAULT=$(mtime_of "$REAL_HOME/.claude/vault")

mkdir -p "$HOME_DIR" "$BIN" "$RECORD" "$PLUGIN/dist" "$CASE_TMP"
ln -s "$REPO/plugin/prompts" "$PLUGIN/prompts"
ln -s "$REPO/plugin/shared" "$PLUGIN/shared"

cat >"$BIN/claude" <<'EOF'
#!/usr/bin/env bash
set -u
rec=${VAULT_TEST_CLAUDE_RECORD:?}
mkdir -p "$rec"
{
  printf '%s\n' '---ARGV---'
  printf '%s\n' "$@"
  printf '%s\n' "VAULT_LOGGER_ACTIVE=${VAULT_LOGGER_ACTIVE-}"
  printf '%s\n' "PWD=${PWD}"
} >>"$rec/calls.txt"
prompt=""
prev=""
json_mode=0
take_prompt=0
for a in "$@"; do
  if [ "$take_prompt" -eq 1 ]; then
    case "$a" in
      -*) ;;
      *) prompt=$a ;;
    esac
    take_prompt=0
  fi
  if [ "$a" = "-p" ]; then
    take_prompt=1
  fi
  if [ "$prev" = "--output-format" ] && [ "$a" = "json" ]; then
    json_mode=1
  fi
  prev=$a
done
if [ -z "$prompt" ] && [ ! -t 0 ]; then
  prompt=$(cat)
fi
{
  printf '%s\n' '---PROMPT---'
  printf '%s\n' "$prompt"
} >>"$rec/prompts.txt"
tx=$(printf '%s\n' "$prompt" | sed -n 's/^Transcript file: //p' | head -n 1)
if [ -n "${tx:-}" ] && [ -f "$tx" ]; then
  cp "$tx" "$rec/transcript.txt"
fi
mode=${VAULT_TEST_CLAUDE_MODE:-marker}
n=0
if [ -f "$rec/count" ]; then
  n=$(cat "$rec/count")
fi
n=$((n + 1))
printf '%s\n' "$n" >"$rec/count"
if [ -n "${VAULT_DIR:-}" ] && [ -d "$VAULT_DIR" ]; then
  printf '%s\n' ran >"$VAULT_DIR/marker-from-claude.md"
  case "$mode" in
    oversize)
      dd if=/dev/zero bs=5000 count=1 2>/dev/null | tr '\0' 'M' >"$VAULT_DIR/MEMORY.md"
      ;;
    shrink)
      if [ "$n" -eq 1 ]; then
        dd if=/dev/zero bs=5000 count=1 2>/dev/null | tr '\0' 'M' >"$VAULT_DIR/MEMORY.md"
      else
        printf '%s\n' '---' >"$VAULT_DIR/MEMORY.md"
        printf '%s\n' 'title: Memory' >>"$VAULT_DIR/MEMORY.md"
        printf '%s\n' small >>"$VAULT_DIR/MEMORY.md"
      fi
      ;;
  esac
fi
if [ "$json_mode" -eq 1 ]; then
  case "$mode" in
    fence)
      printf '%s\n' '{"result":"```json\n{\"repo\":\"repo\",\"prs\":[]}\n```"}'
      ;;
    badjson)
      printf '%s\n' 'this is not json'
      ;;
    die)
      exit 1
      ;;
    *)
      printf '%s\n' '{"result":"{\"repo\":\"repo\",\"prs\":[],\"rewords\":[],\"merges\":[]}\n"}'
      ;;
  esac
fi
exit 0
EOF
chmod +x "$BIN/claude"

cat >"$PLUGIN/dist/harvest.mjs" <<'EOF'
import { appendFileSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const args = process.argv.slice(2);
function flag(name) {
  const i = process.argv.indexOf(name);
  if (i === -1 || i + 1 >= process.argv.length) return '';
  return process.argv[i + 1];
}
// node, the script, then the subcommand. Flags after that must not land here.
const sub = process.argv[2];
if (sub !== 'sync' && sub !== 'lens' && sub !== 'context' && sub !== 'queue') {
  process.stderr.write(`argv[2] is not the subcommand: ${String(sub)}\n`);
  process.exit(2);
}
const cmd = sub === 'lens' ? args[1] : sub;

const log = process.env.VAULT_TEST_HARVEST_LOG;
if (log) {
  appendFileSync(log, `CMD ${cmd}\n`);
  appendFileSync(log, `ARGV ${args.join(' ')}\n`);
}

const code = Number(process.env.VAULT_TEST_HARVEST_EXIT || '0');
if (cmd === 'sync' && code !== 0) {
  process.stderr.write('harvest failed\n');
  process.exit(code);
}
if (cmd === 'sync') {
  const sleepMs = Number(process.env.VAULT_TEST_HARVEST_SLEEP || '0');
  if (sleepMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, sleepMs));
  }
  const state = flag('--state');
  if (state) {
    mkdirSync(state, { recursive: true });
    writeFileSync(
      `${state}/review-sync.json`,
      JSON.stringify({
        lastSyncedAt: new Date().toISOString(),
        login: 'me',
        retry: {},
        hashes: {},
      }),
    );
  }
  const raw = process.env.VAULT_TEST_HARVEST_JSON
    || '{"login":"me","since":"2026-01-01T00:00:00Z","scanned":0,"changed":[],"unchanged":0,"skipped":0,"retrying":0}';
  process.stdout.write(raw.endsWith('\n') ? raw : `${raw}\n`);
} else if (cmd === 'prepare') {
  const changed = flag('--changed');
  let text = '';
  try { text = readFileSync(changed, 'utf8').trim(); } catch { text = ''; }
  const force = process.env.VAULT_TEST_FORCE_BATCH === '1';
  const dir = `${flag('--state')}/lens`;
  mkdirSync(dir, { recursive: true });
  const countPath = `${dir}/prepare-calls.txt`;
  let calls = 0;
  try { calls = Number(readFileSync(countPath, 'utf8')) || 0; } catch { calls = 0; }
  calls += 1;
  writeFileSync(countPath, String(calls));
  const always = process.env.VAULT_TEST_PREPARE_ALWAYS === '1';
  const limit = process.env.VAULT_TEST_PREPARE_ROUNDS;
  const maxRounds = limit === undefined || limit === '' ? 1 : Number(limit);
  if ((!text && !force) || (!always && calls > maxRounds)) {
    process.stdout.write(`${JSON.stringify({ batches: [] })}\n`);
  } else {
    const repos = (process.env.VAULT_TEST_REPOS || 'repo').split(',').filter(Boolean);
    const batches = repos.map((repo) => {
      const inn = `${dir}/${repo}-1.in.json`;
      const out = `${dir}/${repo}-1.out.json`;
      writeFileSync(inn, `{"repo":"${repo}","prs":[]}\n`);
      return { repo, in: inn, out };
    });
    process.stdout.write(`${JSON.stringify({ batches })}\n`);
  }
} else if (cmd === 'apply') {
  const batch = flag('--batch');
  const fail = process.env.VAULT_TEST_APPLY_FAIL || '';
  if (fail === '1' || (fail !== '' && batch.includes(`/${fail}-1.in.json`))) {
    process.stderr.write('apply failed\n');
    process.exit(2);
  }
  process.stdout.write(`${JSON.stringify({
    repo: 'repo',
    rules: { active: 0, candidates: 0, weakened: 0 },
    decisions: 0,
    tuning: 0,
    bytes: 0,
  })}\n`);
} else {
  process.stdout.write('{}\n');
}
EOF

export HOME="$HOME_DIR"
export PATH="$BIN:$PATH"
export CLAUDE_PLUGIN_ROOT="$PLUGIN"
export VAULT_CLAUDE_BIN="$BIN/claude"
export VAULT_TEST_CLAUDE_RECORD="$RECORD"
export VAULT_TEST_HARVEST_LOG="$HARVEST_LOG"
export VAULT_DIR="$VAULT"
export VAULT_STATE_DIR="$STATE"
export TMPDIR="$CASE_TMP"
export VAULT_SESSION_MODEL="haiku"
export VAULT_LENS_MODEL="sonnet"
export VAULT_GITHUB_ORG="example-org"

now_iso() { date -u '+%Y-%m-%dT%H:%M:%SZ'; }

reset_case() {
  rm -rf "$VAULT" "$STATE" "$CASE_TMP"
  mkdir -p "$VAULT" "$STATE/pending" "$STATE/locks" "$STATE/lens" "$CASE_TMP"
  : >"$RECORD/calls.txt"
  : >"$RECORD/prompts.txt"
  rm -f "$RECORD/transcript.txt" "$RECORD/count" "$HARVEST_LOG"
  unset VAULT_LOGGER_ACTIVE CLAUDE_TEAMS_TEAMMATE VAULT_TEST_HARVEST_SLEEP
  unset VAULT_TEST_HARVEST_EXIT VAULT_TEST_HARVEST_JSON VAULT_TEST_FORCE_BATCH
  unset VAULT_TEST_BATCHES VAULT_TEST_APPLY_FAIL VAULT_TEST_CLAUDE_MODE
  unset VAULT_TEST_PREPARE_ROUNDS VAULT_TEST_PREPARE_ALWAYS VAULT_TEST_REPOS
  unset VAULT_LENS_MAX_ROUNDS VAULT_LENS_IMPORT_MAX_ROUNDS VAULT_LENS_DROP_AFTER
  export VAULT_INJECT_MAX_CHARS=9500
  export VAULT_MEMORY_MAX_BYTES=5000
  export VAULT_PERIODIC_SECONDS=1800
  export VAULT_PERIODIC_MIN_GROWTH=20000
  export VAULT_REVIEW_SYNC_SECONDS=21600
  export TMPDIR="$CASE_TMP"
  printf '{"lastSyncedAt":"%s","login":"me","retry":{},"hashes":{}}\n' "$(now_iso)" >"$STATE/review-sync.json"
}

hook_json() {
  local sid="$1" cwd="$2" tx="$3"
  jq -n --arg sid "$sid" --arg cwd "$cwd" --arg tx "$tx" \
    '{session_id:$sid, cwd:$cwd, transcript_path:$tx}' >"$CASE_TMP/hook.json"
}

run_hook() {
  local name="$1"
  hook_json "${2:-}" "${3:-$CASE_TMP}" "${4:-}"
  bash "$SCRIPTS/$name" <"$CASE_TMP/hook.json" >"$CASE_TMP/out" 2>"$CASE_TMP/err"
}

wait_grep() {
  local file="$1" needle="$2" tries="${3:-40}" i=0
  while [ "$i" -lt "$tries" ]; do
    if [ -f "$file" ] && grep -F -q -- "$needle" "$file"; then
      return 0
    fi
    i=$((i + 1))
    sleep 0.1
  done
  return 1
}

count_cmd() {
  local needle="$1"
  if [ ! -f "$HARVEST_LOG" ]; then
    printf '0\n'
    return
  fi
  grep -c "$needle" "$HARVEST_LOG" || true
}

claude_calls() {
  if [ ! -f "$RECORD/calls.txt" ]; then
    printf '0\n'
    return
  fi
  grep -c '^---ARGV---$' "$RECORD/calls.txt" || true
}

jsonl_hello() {
  local dest="$1" extra="${2:-}"
  printf '%s\n' "{\"type\":\"user\",\"message\":{\"role\":\"user\",\"content\":[{\"type\":\"text\",\"text\":\"hello from the session $extra\"}]}}" >"$dest"
}

# --- unit: scrub, render, project key, locks --------------------------------

reset_case
(
  # shellcheck source-path=SCRIPTDIR
  # shellcheck source=../../plugin/scripts/lib.sh
  . "$SCRIPTS/lib.sh"
  cp "$REPO/test/fixtures/secrets.txt" "$CASE_TMP/secrets.txt"
  scrub_file "$CASE_TMP/secrets.txt" || exit 1
  cmp -s "$CASE_TMP/secrets.txt" "$REPO/test/fixtures/secrets.expected.txt" || exit 1
  node -e '
const fs = require("fs");
const pat = fs.readFileSync(process.argv[1], "utf8");
let text = fs.readFileSync(process.argv[2], "utf8");
for (const line of pat.split(/\n/)) {
  if (!line.trim() || /^\s*#/.test(line)) continue;
  text = text.replace(new RegExp(line, "g"), "[REDACTED]");
}
process.stdout.write(text);
' "$REPO/plugin/shared/secret-patterns.txt" "$REPO/test/fixtures/secrets.txt" >"$CASE_TMP/js.txt" || exit 1
  cmp -s "$CASE_TMP/js.txt" "$REPO/test/fixtures/secrets.expected.txt" || exit 1
  kept=$CASE_TMP/kept.txt
  printf 'TOKEN=abcdef\n' >"$kept"
  VAULT_PLUGIN_ROOT=$CASE_TMP/no-patterns
  mkdir -p "$VAULT_PLUGIN_ROOT"
  if scrub_file "$kept"; then exit 1; fi
  cmp -s "$kept" <(printf 'TOKEN=abcdef\n') || exit 1
  mkdir -p "$CASE_TMP/bad-plugin/shared"
  printf '(\n' >"$CASE_TMP/bad-plugin/shared/secret-patterns.txt"
  VAULT_PLUGIN_ROOT=$CASE_TMP/bad-plugin
  if scrub_file "$kept"; then exit 1; fi
  cmp -s "$kept" <(printf 'TOKEN=abcdef\n') || exit 1
  exit 0
) && ok "scrubber matches the shared fixture and fails closed" || bad "scrubber matches the shared fixture and fails closed"

reset_case
(
  # shellcheck source-path=SCRIPTDIR
  # shellcheck source=../../plugin/scripts/lib.sh
  . "$SCRIPTS/lib.sh"
  printf '%s\n' 'path {{CWD}} date {{DATE}}' >"$CASE_TMP/tpl.md"
  # shellcheck disable=SC2034
  TPL_CWD='a/b&c {{DATE}}'
  # shellcheck disable=SC2034
  TPL_DATE='1999'
  render_template "$CASE_TMP/tpl.md" "$CASE_TMP/out.md"
  got=$(cat "$CASE_TMP/out.md")
  printf '%s\n' "$got" | grep -F -q 'a/b&c {{DATE}} date 1999' || exit 1
  exit 0
) && ok "template substitution keeps slashes, ampersands, and tokens inside values" || bad "template substitution keeps slashes, ampersands, and tokens inside values"

reset_case
(
  # shellcheck source-path=SCRIPTDIR
  # shellcheck source=../../plugin/scripts/lib.sh
  . "$SCRIPTS/lib.sh"
  plain=$ROOT/not-a-repo
  mkdir -p "$plain"
  [ "$(repo_key_for "$plain")" = "_local/_scratch" ] || exit 1
  repo=$ROOT/mainrepo
  mkdir -p "$repo"
  git -C "$repo" init -q
  printf 'x\n' >"$repo/f"
  git -C "$repo" add f
  GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.com \
    GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.com \
    git -C "$repo" commit -q -m t
  wt=$ROOT/wt
  git -C "$repo" worktree add -q "$wt" HEAD
  [ "$(repo_key_for "$wt")" = "_local/mainrepo" ] || exit 1
  git -C "$repo" remote add origin 'git@github.com:example-org/example-repo.git'
  [ "$(repo_key_for "$wt")" = "example-org/example-repo" ] || exit 1
  [ "$(repo_key_for "$repo")" = "example-org/example-repo" ] || exit 1
  exit 0
) && ok "project key uses origin, then the main checkout, else _local/_scratch" || bad "project key uses origin, then the main checkout, else _local/_scratch"

reset_case
(
  # shellcheck source-path=SCRIPTDIR
  # shellcheck source=../../plugin/scripts/lib.sh
  . "$SCRIPTS/lib.sh"
  epoch=$(iso_to_epoch '2026-12-03T10:15:00.123Z')
  [ "$epoch" = "1796292900" ] || exit 1
  mkdir -p "$VAULT_LOCKS_DIR/distill"
  printf '999999\n' >"$VAULT_LOCKS_DIR/distill/pid"
  acquire_lock distill 1 || exit 1
  release_lock distill || exit 1
  [ ! -d "$VAULT_LOCKS_DIR/distill" ] || exit 1
  acquire_lock distill 1 || exit 1
  if (
    # shellcheck source-path=SCRIPTDIR
    # shellcheck source=../../plugin/scripts/lib.sh
    . "$SCRIPTS/lib.sh"
    acquire_lock distill 1
  ); then
    exit 1
  fi
  release_lock distill || exit 1
  mkdir -p "$VAULT_LOCKS_DIR/distill"
  printf '%s\n' "$$" >"$VAULT_LOCKS_DIR/distill/pid"
  touch -t 202001010000 "$VAULT_LOCKS_DIR/distill"
  acquire_lock distill 1 || exit 1
  release_lock distill || exit 1
  acquire_lock distill 1 || exit 1
  printf '1\n' >"$VAULT_LOCKS_DIR/distill/pid"
  if release_lock distill; then
    exit 1
  fi
  [ -d "$VAULT_LOCKS_DIR/distill" ] || exit 1
  rm -rf "$VAULT_LOCKS_DIR/distill"
  exit 0
) && ok "locks steal a dead or stale owner and refuse a foreign release" || bad "locks steal a dead or stale owner and refuse a foreign release"

reset_case
(
  # shellcheck source-path=SCRIPTDIR
  # shellcheck source=../../plugin/scripts/lib.sh
  . "$SCRIPTS/lib.sh"
  export LC_ALL=C
  perl -CS -e 'print "a\x{2014}b\x{00B7}c\n"' >"$CASE_TMP/mb.txt"
  [ "$(file_chars "$CASE_TMP/mb.txt")" = "6" ] || exit 1
  [ "$(file_bytes "$CASE_TMP/mb.txt")" = "9" ] || exit 1
  head_chars 3 "$CASE_TMP/mb.txt" "$CASE_TMP/cut.txt"
  [ "$(file_chars "$CASE_TMP/cut.txt")" = "3" ] || exit 1
  [ "$(file_bytes "$CASE_TMP/cut.txt")" = "5" ] || exit 1
  perl -CS -e 'local $/; $_ = <STDIN>; exit(index($_, "\x{2014}") >= 0 ? 0 : 1)' <"$CASE_TMP/cut.txt" || exit 1
  exit 0
) && ok "character caps count em dash and middle dot as one each" || bad "character caps count em dash and middle dot as one each"

reset_case
(
  unset VAULT_LENS_DROP_AFTER VAULT_LENS_MAX_ROUNDS VAULT_LENS_IMPORT_MAX_ROUNDS VAULT_REVIEW_IGNORE_LOGINS
  unset VAULT_DIR VAULT_GITHUB_ORG
  export CLAUDE_PLUGIN_OPTION_GITHUB_ORG=plugin-org
  export CLAUDE_PLUGIN_OPTION_VAULT_DIR=/plugin/vault
  # shellcheck source-path=SCRIPTDIR
  # shellcheck source=../../plugin/scripts/lib.sh
  . "$SCRIPTS/lib.sh"
  [ "$VAULT_LENS_DROP_AFTER" = 4 ] || exit 1
  [ "$VAULT_LENS_MAX_ROUNDS" = 25 ] || exit 1
  [ "$VAULT_LENS_IMPORT_MAX_ROUNDS" = 500 ] || exit 1
  [ "$VAULT_REVIEW_IGNORE_LOGINS" = "copilot-pull-request-reviewer" ] || exit 1
  [ "$VAULT_DIR" = "$HOME/.claude/vault" ] || exit 1
  [ -z "$VAULT_GITHUB_ORG" ] || exit 1
  printf '%s\n' '{"vault_dir":"'"$ROOT/from-file"'","github_org":"from-file"}' >"$VAULT_STATE_DIR/config.json"
  unset VAULT_DIR VAULT_GITHUB_ORG
  # shellcheck source-path=SCRIPTDIR
  # shellcheck source=../../plugin/scripts/lib.sh
  . "$SCRIPTS/lib.sh"
  [ "$VAULT_DIR" = "$ROOT/from-file" ] || exit 1
  [ "$VAULT_GITHUB_ORG" = "from-file" ] || exit 1
  export VAULT_DIR="$ROOT/from-env"
  unset VAULT_GITHUB_ORG
  # shellcheck source-path=SCRIPTDIR
  # shellcheck source=../../plugin/scripts/lib.sh
  . "$SCRIPTS/lib.sh"
  [ "$VAULT_DIR" = "$ROOT/from-env" ] || exit 1
  [ "$VAULT_GITHUB_ORG" = "from-file" ] || exit 1
  unset VAULT_DIR
  export VAULT_GITHUB_ORG=
  # shellcheck source-path=SCRIPTDIR
  # shellcheck source=../../plugin/scripts/lib.sh
  . "$SCRIPTS/lib.sh"
  [ -z "$VAULT_GITHUB_ORG" ] || exit 1
  [ "$VAULT_DIR" = "$ROOT/from-file" ] || exit 1
  unset VAULT_DIR VAULT_GITHUB_ORG
  printf '%s\n' '{}' >"$VAULT_STATE_DIR/config.json"
  # shellcheck source-path=SCRIPTDIR
  # shellcheck source=../../plugin/scripts/lib.sh
  . "$SCRIPTS/lib.sh"
  [ "$VAULT_DIR" = "$HOME/.claude/vault" ] || exit 1
  [ -z "$VAULT_GITHUB_ORG" ] || exit 1
  rm -f "$VAULT_LOG_FILE"
  printf '[]\n' >"$VAULT_STATE_DIR/config.json"
  unset VAULT_DIR VAULT_GITHUB_ORG
  # shellcheck source-path=SCRIPTDIR
  # shellcheck source=../../plugin/scripts/lib.sh
  . "$SCRIPTS/lib.sh"
  [ "$VAULT_DIR" = "$HOME/.claude/vault" ] || exit 1
  [ -z "$VAULT_GITHUB_ORG" ] || exit 1
  n=$(grep -c 'ERROR' "$VAULT_LOG_FILE" || true)
  [ "$n" -eq 1 ] || exit 1
  grep -F -q "$VAULT_STATE_DIR/config.json" "$VAULT_LOG_FILE" || exit 1
  exit 0
) && ok "defaults are lens caps 4, 25, and 500, copilot ignore, and an empty org" || bad "defaults are lens caps 4, 25, and 500, copilot ignore, and an empty org"

# --- manifests --------------------------------------------------------------

jq -e '.hooks.SessionStart[0].matcher == "startup|resume|clear|compact"' "$REPO/plugin/hooks/hooks.json" >/dev/null \
  && ok "SessionStart matches startup, resume, clear, and compact" \
  || bad "SessionStart matches startup, resume, clear, and compact"
jq -e '.hooks.SessionStart[0].matcher | contains("fork") | not' "$REPO/plugin/hooks/hooks.json" >/dev/null \
  && ok "SessionStart does not match fork" || bad "SessionStart does not match fork"
jq -e '.hooks.Stop[0].hooks[0].command | contains("\"${CLAUDE_PLUGIN_ROOT}\"")' "$REPO/plugin/hooks/hooks.json" >/dev/null \
  && ok "hook commands quote CLAUDE_PLUGIN_ROOT" || bad "hook commands quote CLAUDE_PLUGIN_ROOT"
for ev in Stop SessionEnd PreCompact; do
  jq -e --arg ev "$ev" '.hooks[$ev][0].hooks[0].type == "command"' "$REPO/plugin/hooks/hooks.json" >/dev/null \
    && ok "hooks.json wires $ev" || bad "hooks.json wires $ev"
done
jq -e '.hooks.SessionStart[0].hooks[0].timeout == 30
  and .hooks.Stop[0].hooks[0].timeout == 10
  and .hooks.SessionEnd[0].hooks[0].timeout == 15
  and .hooks.PreCompact[0].hooks[0].timeout == 15' \
  "$REPO/plugin/hooks/hooks.json" >/dev/null \
  && ok "hook timeouts match the originals" || bad "hook timeouts match the originals"
grep -F -q '"${CLAUDE_PLUGIN_ROOT}/scripts/review-sync.sh" --days <days> --foreground' \
  "$REPO/plugin/skills/pr-setup/SKILL.md" \
  && grep -F -q 'Bash("${CLAUDE_PLUGIN_ROOT}/scripts/review-sync.sh" --days * --foreground)' \
  "$REPO/plugin/skills/pr-setup/SKILL.md" \
  && ok "pr-setup skill runs review-sync as its allow rule names it" || bad "pr-setup skill runs review-sync as its allow rule names it"
if grep -R -F -q -e 'user_config.' -e '/config`' "$REPO/plugin/skills"; then
  bad "no skill reads plugin options or points at /config"
else
  ok "no skill reads plugin options or points at /config"
fi
if grep -F -q 'review-sync.sh' "$REPO/plugin/skills/setup/SKILL.md"; then
  bad "setup skill does not mention review-sync"
else
  ok "setup skill does not mention review-sync"
fi
jq -e '.name == "vault" and .version == "0.1.0" and (has("userConfig") | not)' \
  "$REPO/plugin/.claude-plugin/plugin.json" >/dev/null \
  && ok "plugin.json name and version, and no userConfig" || bad "plugin.json name and version, and no userConfig"
jq -e '.name == "claude-mem" and .plugins[0].name == "vault" and .plugins[0].source == "./plugin"' \
  "$REPO/.claude-plugin/marketplace.json" >/dev/null \
  && ok "marketplace lists vault at ./plugin" || bad "marketplace lists vault at ./plugin"

# --- guards -----------------------------------------------------------------

for script in session-start.sh stop.sh session-end.sh precompact.sh; do
  reset_case
  hook_json "sid-1" "$CASE_TMP" "$CASE_TMP/none"
  VAULT_LOGGER_ACTIVE=1 bash "$SCRIPTS/$script" <"$CASE_TMP/hook.json" >"$CASE_TMP/out" 2>"$CASE_TMP/err"
  rc=$?
  if [ "$rc" -eq 0 ] && [ ! -s "$CASE_TMP/out" ] && [ ! -s "$CASE_TMP/err" ]; then
    ok "recursion guard silent: $script"
  else
    bad "recursion guard silent: $script" "rc=$rc"
  fi
  CLAUDE_TEAMS_TEAMMATE=1 bash "$SCRIPTS/$script" <"$CASE_TMP/hook.json" >"$CASE_TMP/out" 2>"$CASE_TMP/err"
  rc=$?
  unset CLAUDE_TEAMS_TEAMMATE VAULT_LOGGER_ACTIVE
  if [ "$rc" -eq 0 ] && [ ! -s "$CASE_TMP/out" ]; then
    ok "teammate guard silent: $script"
  else
    bad "teammate guard silent: $script" "rc=$rc"
  fi
done

# --- injection --------------------------------------------------------------

reset_case
dd if=/dev/zero bs=100000 count=1 2>/dev/null | tr '\0' 'M' >"$VAULT/MEMORY.md"
printf 'MEMORY_END_MARKER' >>"$VAULT/MEMORY.md"
mkdir -p "$VAULT/20-Projects/_local/_scratch"
printf 'README_MARKER\n' >"$VAULT/20-Projects/_local/_scratch/README.md"
printf 'LENS_MARKER\n' >"$VAULT/20-Projects/_local/_scratch/review-lens.md"
run_hook session-start.sh "sid-inject" "$CASE_TMP" ""
if jq -e '.hookSpecificOutput.hookEventName == "SessionStart"' "$CASE_TMP/out" >/dev/null; then
  ok "session start emits SessionStart JSON"
else
  bad "session start emits SessionStart JSON" "$(head -c 200 "$CASE_TMP/out")"
fi
ctx_chars=$(jq -j '.hookSpecificOutput.additionalContext' "$CASE_TMP/out" | wc -m | awk '{print $1}')
if [ "$ctx_chars" -le 9500 ]; then
  ok "additionalContext stays within 9500 characters ($ctx_chars)"
else
  bad "additionalContext stays within 9500 characters" "$ctx_chars"
fi
ctx=$(jq -r '.hookSpecificOutput.additionalContext' "$CASE_TMP/out")
printf '%s\n' "$ctx" | grep -F -q 'Your long-term memory' \
  && ok "priority keeps the preamble" || bad "priority keeps the preamble"
printf '%s\n' "$ctx" | grep -F -q 'MEMORY_END_MARKER' \
  && bad "huge MEMORY is cut before its tail" || ok "huge MEMORY is cut before its tail"
printf '%s\n' "$ctx" | grep -F -q "$VAULT" \
  && ok "preamble vault path is substituted" || bad "preamble vault path is substituted"
printf '%s\n' "$ctx" | grep -F -q '{{VAULT_DIR}}' \
  && bad "preamble placeholder removed" || ok "preamble placeholder removed"
printf '%s\n' "$ctx" | grep -F -q 'scopes/<scope>/README.md' \
  && ok "preamble names the scope note" || bad "preamble names the scope note"
printf '%s\n' "$ctx" | grep -F -q '[vault: truncated]' \
  && ok "truncation is marked" || bad "truncation is marked"
printf '%s\n' "$ctx" | grep -F -q 'LENS_MARKER' \
  && bad "lens is not injected" || ok "lens is not injected"
printf '%s\n' "$ctx" | grep -F -q 'README_MARKER' \
  && bad "lower priority README dropped when memory fills the cap" \
  || ok "lower priority README dropped when memory fills the cap"

reset_case
export VAULT_INJECT_MAX_CHARS=400
printf 'MEMORY_END_MARKER\n' >"$VAULT/MEMORY.md"
run_hook session-start.sh "sid-tiny" "$CASE_TMP" ""
ctx=$(jq -r '.hookSpecificOutput.additionalContext' "$CASE_TMP/out")
printf '%s\n' "$ctx" | grep -F -q 'Your long-term memory' \
  && ok "tiny cap still starts with the preamble" || bad "tiny cap still starts with the preamble"
printf '%s\n' "$ctx" | grep -F -q 'MEMORY_END_MARKER' \
  && bad "tiny cap does not prefer memory over the preamble" \
  || ok "tiny cap does not prefer memory over the preamble"
chars=$(jq -j '.hookSpecificOutput.additionalContext' "$CASE_TMP/out" | wc -m | awk '{print $1}')
[ "$chars" -le 400 ] && ok "tiny cap is enforced ($chars)" || bad "tiny cap is enforced" "$chars"

reset_case
printf '[%s] flush: ERROR boom\n' "$(date '+%Y-%m-%d %H:%M:%S')" >"$STATE/vault.log"
run_hook session-start.sh "sid-err" "$CASE_TMP" ""
jq -r '.hookSpecificOutput.additionalContext' "$CASE_TMP/out" | grep -F -q 'errors from the last 24 hours' \
  && ok "recent ERROR in the log is injected first" || bad "recent ERROR in the log is injected first"
reset_case
printf '[2000-01-01 00:00:00] flush: ERROR boom\n' >"$STATE/vault.log"
run_hook session-start.sh "sid-olderr" "$CASE_TMP" ""
jq -r '.hookSpecificOutput.additionalContext' "$CASE_TMP/out" | grep -F -q 'errors from the last 24 hours' \
  && bad "old ERROR is not injected" || ok "old ERROR is not injected"

reset_case
mkdir -p "$VAULT/20-Projects/_local/_scratch/sessions"
printf 'SESSION_KEEP\n' >"$VAULT/20-Projects/_local/_scratch/sessions/2026-01-01-aaaaaaaa.md"
printf 'CONFLICT_MARKER\n' >"$VAULT/20-Projects/_local/_scratch/sessions/note 2.md"
touch "$VAULT/20-Projects/_local/_scratch/sessions/note 2.md"
{
  printf 'SESSION_HEAD'
  dd if=/dev/zero bs=8000 count=1 2>/dev/null | tr '\0' 'A'
  printf 'SESSION_TAIL'
} >"$VAULT/20-Projects/_local/_scratch/sessions/2026-01-02-bbbbbbbb.md"
# Make the long log newest, the short one older, the conflict newest of all.
touch -t 202001010000 "$VAULT/20-Projects/_local/_scratch/sessions/2026-01-01-aaaaaaaa.md"
touch -t 202401010000 "$VAULT/20-Projects/_local/_scratch/sessions/2026-01-02-bbbbbbbb.md"
touch "$VAULT/20-Projects/_local/_scratch/sessions/note 2.md"
printf 'small memory\n' >"$VAULT/MEMORY.md"
run_hook session-start.sh "sid-logs" "$CASE_TMP" ""
ctx=$(jq -r '.hookSpecificOutput.additionalContext' "$CASE_TMP/out")
printf '%s\n' "$ctx" | grep -F -q 'SESSION_HEAD' \
  && ok "newest real session log is injected" || bad "newest real session log is injected"
printf '%s\n' "$ctx" | grep -F -q 'SESSION_TAIL' \
  && bad "session log excerpt stays under 1500 characters" || ok "session log excerpt stays under 1500 characters"
printf '%s\n' "$ctx" | grep -F -q 'CONFLICT_MARKER' \
  && bad "cloud-sync conflict copies are ignored" || ok "cloud-sync conflict copies are ignored"
printf '%s\n' "$ctx" | grep -F -q 'SESSION_KEEP' \
  && ok "second newest session log is injected" || bad "second newest session log is injected"

# --- stop, periodic, precompact, end ---------------------------------------

reset_case
tx=$CASE_TMP/tx.jsonl
{
  printf '%s' '{"type":"user","message":{"role":"user","content":[{"type":"text","text":"'
  dd if=/dev/zero bs=100000 count=1 2>/dev/null | tr '\0' 'M'
  printf '%s\n' '"}]}}'
} >"$tx"
run_hook stop.sh "sid-big" "$CASE_TMP" "$tx"
sleep 0.4
[ "$(claude_calls)" -eq 0 ] && ok "first stop does not distill a large transcript" \
  || bad "first stop does not distill a large transcript" "$(claude_calls)"
[ -f "$STATE/pending/sid-big.json" ] && ok "stop writes a breadcrumb" || bad "stop writes a breadcrumb"
started=$(jq -r '.started_date' "$STATE/pending/sid-big.json")
printf '%s\n' "$started" | grep -E -q '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' \
  && ok "breadcrumb records started_date" || bad "breadcrumb records started_date" "$started"

reset_case
export VAULT_PERIODIC_SECONDS=100
export VAULT_PERIODIC_MIN_GROWTH=200
tx=$CASE_TMP/tx.jsonl
jsonl_hello "$tx"
run_hook stop.sh "sid-stop" "$CASE_TMP" "$tx"
sleep 0.3
[ "$(claude_calls)" -eq 0 ] && ok "stop without interval does not distill" || bad "stop without interval does not distill"
printf '%s\n' '{"type":"user","message":{"role":"user","content":"tiny"}}' >>"$tx"
jq '.last_distilled_at = 1' "$STATE/pending/sid-stop.json" >"$CASE_TMP/bc.json"
mv "$CASE_TMP/bc.json" "$STATE/pending/sid-stop.json"
run_hook stop.sh "sid-stop" "$CASE_TMP" "$tx"
sleep 0.3
[ "$(claude_calls)" -eq 0 ] && ok "interval alone does not distill without growth" \
  || bad "interval alone does not distill without growth"
{
  printf '%s' '{"type":"user","message":{"role":"user","content":"'
  dd if=/dev/zero bs=400 count=1 2>/dev/null | tr '\0' 'G'
  printf '%s\n' '"}}'
} >>"$tx"
jq '.last_distilled_at = 1' "$STATE/pending/sid-stop.json" >"$CASE_TMP/bc.json"
mv "$CASE_TMP/bc.json" "$STATE/pending/sid-stop.json"
run_hook stop.sh "sid-stop" "$CASE_TMP" "$tx"
if wait_grep "$RECORD/calls.txt" '---ARGV---' 30; then
  ok "periodic distill runs after the interval and enough growth"
else
  bad "periodic distill runs after the interval and enough growth" "$(tail -n 5 "$STATE/vault.log" 2>/dev/null)"
fi
[ -f "$STATE/pending/sid-stop.json" ] && ok "periodic flush leaves the breadcrumb" \
  || bad "periodic flush leaves the breadcrumb"

reset_case
tx=$CASE_TMP/tx.jsonl
jsonl_hello "$tx"
printf '0123456789' >"$tx"
jsonl_hello "$tx"
run_hook stop.sh "sid-pre" "$CASE_TMP" "$tx"
: >"$RECORD/calls.txt"
run_hook precompact.sh "sid-pre" "$CASE_TMP" "$tx"
if wait_grep "$RECORD/calls.txt" '---ARGV---' 30; then
  ok "precompact distills without waiting for growth"
else
  bad "precompact distills without waiting for growth"
fi
[ -f "$STATE/pending/sid-pre.json" ] && ok "precompact leaves the breadcrumb" || bad "precompact leaves the breadcrumb"

reset_case
tx=$CASE_TMP/tx.jsonl
jsonl_hello "$tx"
jq -n --arg sid sid-end --arg tx "$tx" --arg cwd "$CASE_TMP" \
  --argjson now "$(date +%s)" \
  '{session_id:$sid, transcript_path:$tx, cwd:$cwd, updated_at:$now, last_distilled_at:$now, started_date:"1999-01-02", transcript_bytes:1}' \
  >"$STATE/pending/sid-end.json"
run_hook session-end.sh "sid-end" "$CASE_TMP" "$tx"
if wait_grep "$RECORD/calls.txt" '1999-01-02' 30; then
  ok "session end distills with the breadcrumb date"
else
  bad "session end distills with the breadcrumb date"
fi
sleep 0.3
[ ! -f "$STATE/pending/sid-end.json" ] && ok "final flush removes the breadcrumb" \
  || bad "final flush removes the breadcrumb"

# --- flush substitution, scrub, memory cap ---------------------------------

reset_case
weird_tmp=$ROOT/tmp\ dir/a\&b
mkdir -p "$weird_tmp"
export TMPDIR="$weird_tmp"
weird_cwd=$ROOT/work\ dir/a\&b
mkdir -p "$weird_cwd"
tx=$weird_cwd/session.jsonl
printf '%s\n' '{"type":"user","message":{"role":"user","content":[{"type":"text","text":"hello from the session ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ012345"}]}}' >"$tx"
jq -n --arg sid abcdef1234567890 --arg tx "$tx" --arg cwd "$weird_cwd" \
  '{session_id:$sid, transcript_path:$tx, cwd:$cwd, updated_at:1, last_distilled_at:1, started_date:"1999-01-02", transcript_bytes:1}' \
  >"$STATE/pending/abcdef1234567890.json"
bash "$SCRIPTS/flush.sh" abcdef1234567890 "$tx" "$weird_cwd" final >"$CASE_TMP/flush.out" 2>"$CASE_TMP/flush.err"
rc=$?
[ "$rc" -eq 0 ] && ok "flush exits 0" || bad "flush exits 0" "$rc"
if grep -F -q "$weird_cwd" "$RECORD/prompts.txt" && grep -F -q "$weird_tmp" "$RECORD/prompts.txt"; then
  ok "flush substitutes paths that contain spaces, & and /"
else
  bad "flush substitutes paths that contain spaces, & and /"
fi
grep -F -q '{{TRANSCRIPT}}' "$RECORD/prompts.txt" \
  && bad "flush removes placeholders" || ok "flush removes placeholders"
grep -F -q '20-Projects/_local/_scratch/sessions/1999-01-02-abcdef12.md' "$RECORD/prompts.txt" \
  && ok "session log path uses started_date and sid8" || bad "session log path uses started_date and sid8"
grep -F -q 'acceptEdits' "$RECORD/calls.txt" && grep -F -q -- '--no-session-persistence' "$RECORD/calls.txt" \
  && grep -F -q 'VAULT_LOGGER_ACTIVE=1' "$RECORD/calls.txt" \
  && grep -F -q 'Read,Write,Edit,Glob,Grep' "$RECORD/calls.txt" \
  && ok "session distill is scoped and marked active" || bad "session distill is scoped and marked active"
grep -F -q "PWD=$VAULT" "$RECORD/calls.txt" \
  && ok "session distill runs in the vault" || bad "session distill runs in the vault" "$(grep '^PWD=' "$RECORD/calls.txt")"
if [ -f "$RECORD/transcript.txt" ] && grep -F -q 'hello from the session' "$RECORD/transcript.txt" \
  && ! grep -F -q 'ghp_' "$RECORD/transcript.txt"; then
  ok "condensed transcript is scrubbed and not the raw file"
else
  bad "condensed transcript is scrubbed and not the raw file"
fi
export TMPDIR="$CASE_TMP"

reset_case
export VAULT_MEMORY_MAX_BYTES=1000
export VAULT_TEST_CLAUDE_MODE=shrink
tx=$CASE_TMP/tx.jsonl
jsonl_hello "$tx"
bash "$SCRIPTS/flush.sh" sid-mem "$tx" "$CASE_TMP" final >"$CASE_TMP/flush.out"
sz=$(wc -c <"$VAULT/MEMORY.md" | awk '{print $1}')
[ "$sz" -le 1000 ] && ok "over-cap MEMORY.md is shrunk ($sz)" || bad "over-cap MEMORY.md is shrunk" "$sz"
grep -F -q 'ERROR MEMORY.md still over cap' "$STATE/vault.log" \
  && bad "shrink under the cap does not log ERROR" || ok "shrink under the cap does not log ERROR"

reset_case
export VAULT_MEMORY_MAX_BYTES=1000
export VAULT_TEST_CLAUDE_MODE=oversize
tx=$CASE_TMP/tx.jsonl
jsonl_hello "$tx"
bash "$SCRIPTS/flush.sh" sid-over "$tx" "$CASE_TMP" final >"$CASE_TMP/flush.out"
grep -F -q 'ERROR MEMORY.md still over cap' "$STATE/vault.log" \
  && ok "MEMORY.md still over cap logs ERROR" || bad "MEMORY.md still over cap logs ERROR"

reset_case
printf '{}\n' >"$CASE_TMP/empty.jsonl"
jq -n --arg sid sid-empty --arg tx "$CASE_TMP/empty.jsonl" --arg cwd "$CASE_TMP" \
  '{session_id:$sid, transcript_path:$tx, cwd:$cwd, updated_at:1, last_distilled_at:1, started_date:"1999-01-02", transcript_bytes:1}' \
  >"$STATE/pending/sid-empty.json"
printf '%s\n' 'example-org/example-repo' >"$STATE/pending/sid-empty.project"
bash "$SCRIPTS/flush.sh" sid-empty "$CASE_TMP/empty.jsonl" "$CASE_TMP" final >"$CASE_TMP/flush.out"
[ "$(claude_calls)" -eq 0 ] && ok "empty condense does not call claude" || bad "empty condense does not call claude"
grep -F -q 'ERROR condense empty' "$STATE/vault.log" \
  && ok "empty condense logs ERROR" || bad "empty condense logs ERROR"
[ ! -f "$STATE/pending/sid-empty.json" ] && ok "final flush drops a breadcrumb it cannot distill" \
  || bad "final flush drops a breadcrumb it cannot distill"
[ ! -f "$STATE/pending/sid-empty.project" ] && ok "final flush drops the project file when it cannot distill" \
  || bad "final flush drops the project file when it cannot distill"

# --- orphans ----------------------------------------------------------------

reset_case
export VAULT_PERIODIC_SECONDS=10
mkdir -p "$CASE_TMP/tx"
jsonl_hello "$CASE_TMP/tx/stale.jsonl" STALE_TOKEN
jsonl_hello "$CASE_TMP/tx/fresh.jsonl" FRESH_TOKEN
jsonl_hello "$CASE_TMP/tx/self.jsonl" SELF_TOKEN
now=$(date +%s)
old=$((now - 100))
jq -n --arg tx "$CASE_TMP/tx/stale.jsonl" --arg cwd "$CASE_TMP" --argjson t "$old" \
  '{session_id:"sid-stale", transcript_path:$tx, cwd:$cwd, updated_at:$t, last_distilled_at:$t, started_date:"1999-01-02", transcript_bytes:1}' \
  >"$STATE/pending/sid-stale.json"
jq -n --arg tx "$CASE_TMP/tx/fresh.jsonl" --arg cwd "$CASE_TMP" --argjson t "$now" \
  '{session_id:"sid-fresh", transcript_path:$tx, cwd:$cwd, updated_at:$t, last_distilled_at:$t, started_date:"1999-01-02", transcript_bytes:1}' \
  >"$STATE/pending/sid-fresh.json"
jq -n --arg tx "$CASE_TMP/tx/self.jsonl" --arg cwd "$CASE_TMP" --argjson t "$old" \
  '{session_id:"sid-self", transcript_path:$tx, cwd:$cwd, updated_at:$t, last_distilled_at:$t, started_date:"1999-01-02", transcript_bytes:1}' \
  >"$STATE/pending/sid-self.json"
run_hook session-start.sh "sid-self" "$CASE_TMP" ""
if wait_grep "$RECORD/transcript.txt" 'STALE_TOKEN' 40; then
  ok "orphan drain flushes a stale breadcrumb"
else
  bad "orphan drain flushes a stale breadcrumb"
fi
sleep 0.4
if grep -F -q 'FRESH_TOKEN' "$RECORD/transcript.txt" || grep -F -q 'SELF_TOKEN' "$RECORD/transcript.txt"; then
  bad "orphan drain skips fresh and current breadcrumbs"
else
  ok "orphan drain skips fresh and current breadcrumbs"
fi
[ "$(claude_calls)" -eq 1 ] && ok "orphan drain flushes one session" || bad "orphan drain flushes one session" "$(claude_calls)"

# --- review sync ------------------------------------------------------------

reset_case
rm -f "$STATE/review-sync.json"
run_hook session-start.sh "sid-noreview" "$CASE_TMP" ""
sleep 0.5
[ "$(count_cmd 'CMD sync')" -eq 0 ] && ok "missing review-sync.json does not start a sync" \
  || bad "missing review-sync.json does not start a sync" "$(count_cmd 'CMD sync')"
if [ -f "$STATE/vault.log" ] && grep -E -q 'ERROR|starting review sync' "$STATE/vault.log"; then
  bad "missing review-sync.json stays quiet" "$(cat "$STATE/vault.log")"
else
  ok "missing review-sync.json stays quiet"
fi

reset_case
run_hook session-start.sh "sid-throttle" "$CASE_TMP" ""
sleep 0.5
[ "$(count_cmd 'CMD sync')" -eq 0 ] && ok "fresh lastSyncedAt skips review sync" \
  || bad "fresh lastSyncedAt skips review sync" "$(count_cmd 'CMD sync')"

reset_case
mem_path=$ROOT/mem-path
mkdir -p "$mem_path"
for tool in jq perl date awk wc cp mkdir mktemp cat rm mv find iconv git basename dirname tr head tail sleep; do
  src=$(command -v "$tool" || true)
  if [ -n "$src" ]; then
    ln -sf "$src" "$mem_path/$tool"
  fi
done
old_path=$PATH
PATH="$BIN:$mem_path"
if command -v node >/dev/null 2>&1 || command -v gh >/dev/null 2>&1; then
  bad "memory path has no node or gh" "node=$(command -v node || true) gh=$(command -v gh || true)"
else
  ok "memory path has no node or gh"
fi
tx=$CASE_TMP/mem.jsonl
jsonl_hello "$tx"
run_hook session-start.sh "sid-mem" "$CASE_TMP" "$tx"
run_hook stop.sh "sid-mem" "$CASE_TMP" "$tx"
run_hook precompact.sh "sid-mem" "$CASE_TMP" "$tx"
run_hook session-end.sh "sid-mem" "$CASE_TMP" "$tx"
bash "$SCRIPTS/flush.sh" "sid-mem" "$tx" "$CASE_TMP" periodic >/dev/null 2>&1 || true
sleep 1
PATH=$old_path
if [ -f "$STATE/vault.log" ] && grep -F -q 'ERROR' "$STATE/vault.log"; then
  bad "memory hooks run with node and gh absent" "$(grep -F 'ERROR' "$STATE/vault.log")"
else
  ok "memory hooks run with node and gh absent"
fi

reset_case
printf '{"lastSyncedAt":"2000-01-01T00:00:00Z","login":"me","retry":{},"hashes":{}}\n' >"$STATE/review-sync.json"
run_hook session-start.sh "sid-due" "$CASE_TMP" ""
if wait_grep "$HARVEST_LOG" 'CMD sync' 30; then
  ok "stale lastSyncedAt starts review sync"
else
  bad "stale lastSyncedAt starts review sync"
fi
sleep 0.4
[ "$(count_cmd 'CMD prepare')" -ge 1 ] && ok "empty changed still runs lens prepare" \
  || bad "empty changed still runs lens prepare"
[ "$(claude_calls)" -eq 0 ] && ok "empty changed skips the lens classifier" \
  || bad "empty changed skips the lens classifier" "$(claude_calls)"

reset_case
export VAULT_TEST_HARVEST_JSON='{"login":"me","since":"2026-01-01T00:00:00Z","scanned":4,"changed":["example-org/example-repo#1"],"unchanged":1,"skipped":0,"retrying":0}'
export VAULT_TEST_HARVEST_SLEEP=0
bash "$SCRIPTS/review-sync.sh" --foreground >"$CASE_TMP/sync.out" 2>"$CASE_TMP/sync.err"
rc=$?
[ "$rc" -eq 0 ] && ok "foreground review sync exits 0" || bad "foreground review sync exits 0" "$rc"
grep -F -q 'vault-review-sync: scanned=4 changed=1 applied=1 rounds=1' "$CASE_TMP/sync.out" \
  && ok "foreground summary reports scanned, changed, applied, rounds" || bad "foreground summary reports scanned, changed, applied, rounds" "$(cat "$CASE_TMP/sync.out")"
grep -F -q 'acceptEdits' "$RECORD/calls.txt" \
  && bad "lens classifier does not use acceptEdits" || ok "lens classifier does not use acceptEdits"
grep -F -q -- '--tools' "$RECORD/calls.txt" && grep -F -q -- '--output-format' "$RECORD/calls.txt" \
  && grep -x -F -q 'json' "$RECORD/calls.txt" \
  && ok "lens classifier has no tools and returns JSON" || bad "lens classifier has no tools and returns JSON"
grep -F -q "PWD=$STATE/lens" "$RECORD/calls.txt" \
  && ok "lens classifier runs in the lens dir" || bad "lens classifier runs in the lens dir"
grep -F -q '<batch-input>' "$RECORD/prompts.txt" && grep -F -q '</batch-input>' "$RECORD/prompts.txt" \
  && perl -0777 -e '
    local $/; my $p = <STDIN>;
    my $in = do { local $/; open my $f, "<", $ARGV[0] or exit 1; <$f> };
    exit(index($p, "<batch-input>\n" . $in . "\n</batch-input>") >= 0 ? 0 : 1);
  ' "$STATE/lens/repo-1.in.json" <"$RECORD/prompts.txt" \
  && ok "lens prompt includes the batch input" || bad "lens prompt includes the batch input"
first_argv=$(grep '^ARGV ' "$HARVEST_LOG" | head -n 1)
printf '%s\n' "$first_argv" | grep -E -q '^ARGV sync --vault ' \
  && ok "harvest subcommand comes before --vault" || bad "harvest subcommand comes before --vault" "$first_argv"
grep '^ARGV ' "$HARVEST_LOG" | grep -E -q 'lens prepare --changed .* --vault ' \
  && ok "lens prepare comes before its flags" || bad "lens prepare comes before its flags"
grep -F -q '{{DATE}}' "$RECORD/prompts.txt" \
  && bad "lens date placeholder is substituted" || ok "lens date placeholder is substituted"
[ -f "$STATE/lens/repo-1.out.json" ] && grep -F -q '"repo"' "$STATE/lens/repo-1.out.json" \
  && ok "classifier reply is written to the out file" || bad "classifier reply is written to the out file"
[ ! -d "$STATE/locks/distill" ] && [ ! -d "$STATE/locks/review-sync" ] \
  && ok "review sync releases both locks" || bad "review sync releases both locks"
[ "$(count_cmd 'CMD apply')" -eq 1 ] && ok "lens apply runs after the classifier" \
  || bad "lens apply runs after the classifier"

reset_case
export VAULT_TEST_HARVEST_JSON='{"login":"me","since":"2026-01-01T00:00:00Z","scanned":1,"changed":["example-org/example-repo#9"],"unchanged":0,"skipped":0,"retrying":0}'
export VAULT_TEST_CLAUDE_MODE=fence
bash "$SCRIPTS/review-sync.sh" --foreground >"$CASE_TMP/sync.out" 2>"$CASE_TMP/sync.err"
rc=$?
[ "$rc" -eq 0 ] && ok "fenced classifier reply still exits 0" || bad "fenced classifier reply still exits 0" "$rc"
out_reply=$(cat "$STATE/lens/repo-1.out.json")
printf '%s\n' "$out_reply" | grep -F -q '{"repo":"repo","prs":[]}' \
  && ! printf '%s\n' "$out_reply" | grep -F -q '```' \
  && ok "a fenced reply is unwrapped" || bad "a fenced reply is unwrapped" "$out_reply"

reset_case
export VAULT_TEST_HARVEST_JSON='{"login":"me","since":"2026-01-01T00:00:00Z","scanned":1,"changed":["example-org/example-repo#8"],"unchanged":0,"skipped":0,"retrying":0}'
export VAULT_TEST_CLAUDE_MODE=badjson
bash "$SCRIPTS/review-sync.sh" --foreground >"$CASE_TMP/sync.out" 2>"$CASE_TMP/sync.err"
rc=$?
[ "$rc" -eq 1 ] && ok "a non-JSON envelope fails the batch" || bad "a non-JSON envelope fails the batch" "$rc"
[ "$(count_cmd 'CMD apply')" -eq 0 ] && ok "a bad envelope does not run lens apply" \
  || bad "a bad envelope does not run lens apply" "$(count_cmd 'CMD apply')"
[ ! -e "$STATE/lens/repo-1.out.json" ] && [ -z "$(find "$STATE/lens" -name 'reply.*' -print)" ] \
  && ok "a bad envelope leaves no out file" || bad "a bad envelope leaves no out file"

reset_case
export VAULT_TEST_HARVEST_JSON='{"login":"me","since":"2026-01-01T00:00:00Z","scanned":1,"changed":["example-org/example-repo#7"],"unchanged":0,"skipped":0,"retrying":0}'
export VAULT_TEST_CLAUDE_MODE=die
printf 'stale\n' >"$STATE/lens/repo-1.out.json"
bash "$SCRIPTS/review-sync.sh" --foreground >"$CASE_TMP/sync.out" 2>"$CASE_TMP/sync.err"
rc=$?
[ "$rc" -eq 1 ] && ok "a crashed classifier fails the batch" || bad "a crashed classifier fails the batch" "$rc"
[ "$(count_cmd 'CMD apply')" -eq 0 ] && [ ! -e "$STATE/lens/repo-1.out.json" ] \
  && [ -z "$(find "$STATE/lens" -name 'reply.*' -print)" ] \
  && ok "a crashed classifier leaves no out file and does not apply" \
  || bad "a crashed classifier leaves no out file and does not apply"

reset_case
export VAULT_TEST_HARVEST_JSON='{"login":"me","since":"2026-01-01T00:00:00Z","scanned":3,"changed":["example-org/example-repo#3"],"unchanged":0,"skipped":0,"retrying":0}'
export VAULT_TEST_PREPARE_ROUNDS=3
bash "$SCRIPTS/review-sync.sh" --foreground >"$CASE_TMP/sync.out" 2>"$CASE_TMP/sync.err"
rc=$?
[ "$rc" -eq 0 ] && ok "three prepare rounds then an empty list exits 0" || bad "three prepare rounds then an empty list exits 0" "$rc"
[ "$(claude_calls)" -eq 3 ] && [ "$(count_cmd 'CMD apply')" -eq 3 ] \
  && grep -F -q 'rounds=3' "$CASE_TMP/sync.out" \
  && ok "three rounds run three classifiers and three applies" \
  || bad "three rounds run three classifiers and three applies" "calls=$(claude_calls) apply=$(count_cmd 'CMD apply') out=$(cat "$CASE_TMP/sync.out")"

reset_case
export VAULT_TEST_HARVEST_JSON='{"login":"me","since":"2026-01-01T00:00:00Z","scanned":2,"changed":["example-org/example-repo#1","example-org/other-repo#2"],"unchanged":0,"skipped":0,"retrying":0}'
export VAULT_TEST_REPOS=example-repo,other-repo
export VAULT_TEST_APPLY_FAIL=other-repo
bash "$SCRIPTS/review-sync.sh" --foreground >"$CASE_TMP/sync.out" 2>"$CASE_TMP/sync.err"
rc=$?
[ "$rc" -eq 1 ] && ok "one failed apply exits 1 in foreground" || bad "one failed apply exits 1 in foreground" "$rc"
[ "$(count_cmd 'CMD apply')" -eq 2 ] && grep -F -q 'applied=1 rounds=1' "$CASE_TMP/sync.out" \
  && ok "the other repo in the round still applies" || bad "the other repo in the round still applies" "apply=$(count_cmd 'CMD apply') out=$(cat "$CASE_TMP/sync.out")"
[ "$(count_cmd 'CMD prepare')" -eq 1 ] && ok "a failed round does not start another" \
  || bad "a failed round does not start another" "$(count_cmd 'CMD prepare')"

reset_case
export VAULT_TEST_HARVEST_JSON='{"login":"me","since":"2026-01-01T00:00:00Z","scanned":2,"changed":["example-org/example-repo#4"],"unchanged":0,"skipped":0,"retrying":0}'
export VAULT_TEST_PREPARE_ALWAYS=1
export VAULT_LENS_MAX_ROUNDS=2
export VAULT_LENS_IMPORT_MAX_ROUNDS=9
bash "$SCRIPTS/review-sync.sh" --foreground >"$CASE_TMP/sync.out" 2>"$CASE_TMP/sync.err"
rc=$?
[ "$rc" -eq 1 ] && ok "hitting the round cap with batches left exits 1" || bad "hitting the round cap with batches left exits 1" "$rc"
[ "$(count_cmd 'CMD prepare')" -eq 3 ] && [ "$(claude_calls)" -eq 2 ] \
  && [ -f "$STATE/lens/repo-1.in.json" ] \
  && ok "the cap stops after prepare and leaves the batch file" \
  || bad "the cap stops after prepare and leaves the batch file" "prepare=$(count_cmd 'CMD prepare') calls=$(claude_calls)"
cap_n=$(grep -c 'ERROR lens round cap' "$STATE/vault.log" || true)
[ "$cap_n" -eq 1 ] && grep -F -q 'ERROR lens round cap 2 reached' "$STATE/vault.log" \
  && ! grep -F -q 'ERROR lens round cap 9 reached' "$STATE/vault.log" \
  && ok "a sync without --days uses the normal cap" || bad "a sync without --days uses the normal cap" "$cap_n"

reset_case
export VAULT_TEST_HARVEST_JSON='{"login":"me","since":"2026-01-01T00:00:00Z","scanned":2,"changed":["example-org/example-repo#6"],"unchanged":0,"skipped":0,"retrying":0}'
export VAULT_TEST_PREPARE_ROUNDS=2
export VAULT_LENS_MAX_ROUNDS=2
bash "$SCRIPTS/review-sync.sh" --foreground >"$CASE_TMP/sync.out" 2>"$CASE_TMP/sync.err"
rc=$?
cap_n=$(grep -c 'ERROR lens round cap' "$STATE/vault.log" || true)
[ "$rc" -eq 0 ] && [ "$cap_n" -eq 0 ] && [ "$(claude_calls)" -eq 2 ] \
  && grep -F -q 'rounds=2' "$CASE_TMP/sync.out" \
  && ok "finishing exactly at the cap is not an error" \
  || bad "finishing exactly at the cap is not an error" "rc=$rc cap=$cap_n calls=$(claude_calls) out=$(cat "$CASE_TMP/sync.out")"

reset_case
export VAULT_TEST_HARVEST_JSON='{"login":"me","since":"2026-01-01T00:00:00Z","scanned":0,"changed":[],"unchanged":0,"skipped":0,"retrying":0}'
bash "$SCRIPTS/review-sync.sh" --days 0 --foreground >"$CASE_TMP/sync.out" 2>"$CASE_TMP/sync.err"
rc=$?
grep '^ARGV ' "$HARVEST_LOG" | head -n 1 | grep -E -q '^ARGV sync --days 0 --vault ' \
  && [ "$rc" -eq 0 ] \
  && ok "--days 0 is passed to the harvester" || bad "--days 0 is passed to the harvester" "rc=$rc $(grep '^ARGV ' "$HARVEST_LOG" | head -n 1)"

reset_case
export VAULT_TEST_HARVEST_JSON='{"login":"me","since":"2026-01-01T00:00:00Z","scanned":4,"changed":["example-org/example-repo#11"],"unchanged":0,"skipped":0,"retrying":0}'
export VAULT_TEST_PREPARE_ALWAYS=1
export VAULT_LENS_MAX_ROUNDS=9
export VAULT_LENS_IMPORT_MAX_ROUNDS=2
bash "$SCRIPTS/review-sync.sh" --days 90 --foreground >"$CASE_TMP/sync.out" 2>"$CASE_TMP/sync.err"
rc=$?
[ "$rc" -eq 1 ] && [ "$(count_cmd 'CMD prepare')" -eq 3 ] && [ "$(claude_calls)" -eq 2 ] \
  && grep -F -q 'ERROR lens round cap 2 reached' "$STATE/vault.log" \
  && ! grep -F -q 'ERROR lens round cap 9 reached' "$STATE/vault.log" \
  && ok "--days uses the import cap" || bad "--days uses the import cap" "rc=$rc prepare=$(count_cmd 'CMD prepare') calls=$(claude_calls)"

reset_case
export VAULT_TEST_HARVEST_JSON='{"login":"me","since":"2026-01-01T00:00:00Z","scanned":1,"changed":["example-org/example-repo#12"],"unchanged":0,"skipped":0,"retrying":0}'
bash "$SCRIPTS/review-sync.sh" --pr 'example-org/example-repo#12' --foreground >"$CASE_TMP/sync.out" 2>"$CASE_TMP/sync.err"
rc=$?
grep '^ARGV ' "$HARVEST_LOG" | head -n 1 | grep -E -q '^ARGV sync --pr example-org/example-repo#12 --vault ' \
  && [ "$rc" -eq 0 ] && [ "$(claude_calls)" -eq 1 ] && [ "$(count_cmd 'CMD apply')" -eq 1 ] \
  && grep -F -q 'applied=1' "$CASE_TMP/sync.out" \
  && ok "--pr is passed through and the lens runs" \
  || bad "--pr is passed through and the lens runs" "rc=$rc calls=$(claude_calls) apply=$(count_cmd 'CMD apply') $(grep '^ARGV ' "$HARVEST_LOG" | head -n 1)"

reset_case
export VAULT_TEST_HARVEST_JSON='{"login":"me","since":"2026-01-01T00:00:00Z","scanned":1,"changed":["example-org/example-repo#12"],"unchanged":0,"skipped":0,"retrying":0}'
export VAULT_TEST_PREPARE_ALWAYS=1
export VAULT_LENS_MAX_ROUNDS=2
export VAULT_LENS_IMPORT_MAX_ROUNDS=9
bash "$SCRIPTS/review-sync.sh" --pr 'example-org/example-repo#12' --foreground >"$CASE_TMP/sync.out" 2>"$CASE_TMP/sync.err"
rc=$?
[ "$rc" -eq 1 ] && [ "$(claude_calls)" -eq 2 ] \
  && grep -F -q 'ERROR lens round cap 2 reached' "$STATE/vault.log" \
  && ! grep -F -q 'ERROR lens round cap 9 reached' "$STATE/vault.log" \
  && ok "--pr uses the normal round cap" || bad "--pr uses the normal round cap" "rc=$rc calls=$(claude_calls)"

reset_case
bash "$SCRIPTS/review-sync.sh" --pr 'example-org/example-repo#12' --days 1 >"$CASE_TMP/sync.out" 2>"$CASE_TMP/sync.err"
rc=$?
[ "$rc" -eq 2 ] && [ "$(count_cmd 'CMD sync')" -eq 0 ] \
  && ok "--pr with --days exits 2" || bad "--pr with --days exits 2" "rc=$rc sync=$(count_cmd 'CMD sync')"
bash "$SCRIPTS/review-sync.sh" --days 0 --pr 'example-org/example-repo#12' --foreground >"$CASE_TMP/sync.out" 2>"$CASE_TMP/sync.err"
rc=$?
[ "$rc" -eq 2 ] && [ "$(count_cmd 'CMD sync')" -eq 0 ] \
  && ok "--days with --pr exits 2" || bad "--days with --pr exits 2" "rc=$rc"

reset_case
bash "$SCRIPTS/review-sync.sh" --pr 'not a ref' --foreground >"$CASE_TMP/sync.out" 2>"$CASE_TMP/sync.err"
rc=$?
[ "$rc" -eq 2 ] && [ "$(count_cmd 'CMD sync')" -eq 0 ] \
  && ok "a bad ref exits 2 before harvest" || bad "a bad ref exits 2 before harvest" "rc=$rc sync=$(count_cmd 'CMD sync')"
bash "$SCRIPTS/review-sync.sh" --pr 'example-org/example-repo' >"$CASE_TMP/sync.out" 2>"$CASE_TMP/sync.err"
rc=$?
[ "$rc" -eq 2 ] && [ "$(count_cmd 'CMD sync')" -eq 0 ] \
  && ok "a ref without a number exits 2" || bad "a ref without a number exits 2" "rc=$rc"
bash "$SCRIPTS/review-sync.sh" --pr '' >"$CASE_TMP/sync.out" 2>"$CASE_TMP/sync.err"
rc=$?
[ "$rc" -eq 2 ] && [ "$(count_cmd 'CMD sync')" -eq 0 ] \
  && ok "an empty --pr exits 2 before harvest" || bad "an empty --pr exits 2 before harvest" "rc=$rc sync=$(count_cmd 'CMD sync')"
bash "$SCRIPTS/review-sync.sh" --days '' --foreground >"$CASE_TMP/sync.out" 2>"$CASE_TMP/sync.err"
rc=$?
[ "$rc" -eq 2 ] && [ "$(count_cmd 'CMD sync')" -eq 0 ] \
  && ok "an empty --days exits 2 before harvest" || bad "an empty --days exits 2 before harvest" "rc=$rc sync=$(count_cmd 'CMD sync')"
bash "$SCRIPTS/review-sync.sh" --pr --foreground >"$CASE_TMP/sync.out" 2>"$CASE_TMP/sync.err"
rc=$?
[ "$rc" -eq 2 ] && [ "$(count_cmd 'CMD sync')" -eq 0 ] \
  && ok "--pr --foreground exits 2 before harvest" || bad "--pr --foreground exits 2 before harvest" "rc=$rc sync=$(count_cmd 'CMD sync')"

reset_case
marker=$CASE_TMP/injected
bash "$SCRIPTS/review-sync.sh" --pr "example-org/example-repo#1; touch $marker" >"$CASE_TMP/sync.out" 2>"$CASE_TMP/sync.err"
rc=$?
[ "$rc" -eq 2 ] && [ ! -e "$marker" ] && [ "$(count_cmd 'CMD sync')" -eq 0 ] \
  && ok "a ref with a semicolon cannot inject a command" \
  || bad "a ref with a semicolon cannot inject a command" "rc=$rc marker=$(ls "$marker" 2>/dev/null || echo absent)"
bash "$SCRIPTS/review-sync.sh" --pr "example-org/example-repo#1\$(touch $marker)" >"$CASE_TMP/sync.out" 2>"$CASE_TMP/sync.err"
rc=$?
[ "$rc" -eq 2 ] && [ ! -e "$marker" ] && [ "$(count_cmd 'CMD sync')" -eq 0 ] \
  && ok "a ref with a command substitution cannot inject a command" \
  || bad "a ref with a command substitution cannot inject a command" "rc=$rc"

reset_case
export VAULT_TEST_HARVEST_JSON='{"login":"me","since":"2026-01-01T00:00:00Z","scanned":1,"changed":["example-org/example-repo#5"],"unchanged":0,"skipped":0,"retrying":0}'
export VAULT_TEST_PREPARE_ROUNDS=0
bash "$SCRIPTS/review-sync.sh" --foreground >"$CASE_TMP/sync.out" 2>"$CASE_TMP/sync.err"
rc=$?
[ "$rc" -eq 0 ] && [ "$(claude_calls)" -eq 0 ] && [ "$(count_cmd 'CMD prepare')" -eq 1 ] \
  && grep -F -q 'rounds=0' "$CASE_TMP/sync.out" \
  && ok "an empty first prepare does not classify" || bad "an empty first prepare does not classify" "rc=$rc calls=$(claude_calls)"

reset_case
export VAULT_TEST_HARVEST_EXIT=4
bash "$SCRIPTS/review-sync.sh" --foreground >"$CASE_TMP/sync.out" 2>"$CASE_TMP/sync.err"
rc=$?
[ "$rc" -eq 4 ] && ok "foreground passes the harvest exit code" || bad "foreground passes the harvest exit code" "$rc"
bash "$SCRIPTS/review-sync.sh" >"$CASE_TMP/sync.out" 2>"$CASE_TMP/sync.err"
rc=$?
[ "$rc" -eq 0 ] && ok "background review sync exits 0 on harvest failure" \
  || bad "background review sync exits 0 on harvest failure" "$rc"

reset_case
printf '{"lastSyncedAt":"2000-01-01T00:00:00Z","login":"me","retry":{},"hashes":{}}\n' >"$STATE/review-sync.json"
export VAULT_TEST_HARVEST_SLEEP=3000
hook_json sid-a "$CASE_TMP" ""
start_s=$(date +%s)
bash "$SCRIPTS/session-start.sh" <"$CASE_TMP/hook.json" >"$CASE_TMP/o1" &
p1=$!
bash "$SCRIPTS/session-start.sh" <"$CASE_TMP/hook.json" >"$CASE_TMP/o2" &
p2=$!
wait "$p1"
wait "$p2"
end_s=$(date +%s)
elapsed=$((end_s - start_s))
if [ "$elapsed" -le 2 ]; then
  ok "two session starts return without waiting for review sync (${elapsed}s)"
else
  bad "two session starts return without waiting for review sync" "${elapsed}s"
fi
sleep 4
[ "$(count_cmd 'CMD sync')" -eq 1 ] && ok "two concurrent starts run one review sync" \
  || bad "two concurrent starts run one review sync" "$(count_cmd 'CMD sync')"
unset VAULT_TEST_HARVEST_SLEEP
: >"$HARVEST_LOG"
run_hook session-start.sh "sid-after" "$CASE_TMP" ""
sleep 0.5
[ "$(count_cmd 'CMD sync')" -eq 0 ] && ok "a sync that just finished is not started again" \
  || bad "a sync that just finished is not started again"

# --- session project and scopes (§9e) ---------------------------------------

git_repo() {
  local dir="$1" url="$2"
  rm -rf "$dir"
  mkdir -p "$dir"
  git -C "$dir" init -q
  printf 'seed\n' >"$dir/README.md"
  git -C "$dir" add README.md
  GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.com \
    GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.com \
    git -C "$dir" commit -q -m t
  git -C "$dir" remote add origin "$url"
}

write_tx() {
  local dest="$1"
  shift
  jq -nc '{type:"user",message:{role:"user",content:[{type:"text",text:"hello from the session"}]}}' >"$dest"
  if [ "$#" -gt 0 ]; then
    printf '%s\n' "$@" >>"$dest"
  fi
}

tool_edit() {
  jq -nc --arg id "$1" --arg name "$2" --arg path "$3" --argjson err "${4:-false}" '{
    type:"assistant",
    message:{role:"assistant",content:[{
      type:"tool_use", id:$id, name:$name,
      input:{file_path:$path, old_string:"a", new_string:"b"}
    }]}
  },
  {
    type:"user",
    message:{role:"user",content:[{
      type:"tool_result", tool_use_id:$id, is_error:$err, content:"ok"
    }]}
  }'
}

tool_notebook() {
  jq -nc --arg id "$1" --arg path "$2" '{
    type:"assistant",
    message:{role:"assistant",content:[{
      type:"tool_use", id:$id, name:"NotebookEdit",
      input:{notebook_path:$path, new_source:"x", cell_id:"c"}
    }]}
  },
  {
    type:"user",
    message:{role:"user",content:[{
      type:"tool_result", tool_use_id:$id, is_error:false, content:"ok"
    }]}
  }'
}

# review_call <id> <ref> [is_error] [eq]
# eq puts --pr=ref before the context subcommand. The result body is not JSON.
review_call() {
  local id="$1" ref="$2" err="${3:-false}" style="${4:-words}" cmd
  case "$style" in
    eq) cmd="node \"/opt/plugin/dist/harvest.mjs\" --vault \"/tmp/v\" --pr=${ref} context --state \"/tmp/s\"" ;;
    *) cmd="node \"/opt/plugin/dist/harvest.mjs\" context --state \"/tmp/s\" --pr \"${ref}\" --vault \"/tmp/v\"" ;;
  esac
  jq -nc --arg id "$id" --arg cmd "$cmd" --argjson err "$err" '{
    type:"assistant",
    message:{role:"assistant",content:[{
      type:"tool_use", id:$id, name:"Bash",
      input:{command:$cmd, description:"pull request context"}
    }]}
  },
  {
    type:"user",
    message:{role:"user",content:[{
      type:"tool_result", tool_use_id:$id, is_error:$err, content:"ok"
    }]}
  }'
}

# write_meta <owner> <repo> <key> <number> <scope> 
# scope may be empty. The repo field keeps the owner and repo casing given here.
write_meta() {
  local owner="$1" repo="$2" key="$3" num="$4" scope="$5" owner_lc repo_lc
  owner_lc=$(printf '%s' "$owner" | tr '[:upper:]' '[:lower:]')
  repo_lc=$(printf '%s' "$repo" | tr '[:upper:]' '[:lower:]')
  mkdir -p "$STATE/briefs/$owner_lc"
  if [ -n "$scope" ]; then
    jq -n --arg repo "$owner/$repo" --arg key "$key" --argjson num "$num" --arg scope "$scope" \
      '{repo:$repo, key:$key, number:$num, headSha:"abc", scopes:[$scope]}' \
      >"$STATE/briefs/$owner_lc/$repo_lc-$num.meta.json"
  else
    jq -n --arg repo "$owner/$repo" --arg key "$key" --argjson num "$num" \
      '{repo:$repo, key:$key, number:$num, headSha:"abc", scopes:[]}' \
      >"$STATE/briefs/$owner_lc/$repo_lc-$num.meta.json"
  fi
}

write_bc() {
  local sid="$1" tx="$2" cwd="$3" started="$4"
  jq -n --arg sid "$sid" --arg tx "$tx" --arg cwd "$cwd" --arg started "$started" \
    '{session_id:$sid, transcript_path:$tx, cwd:$cwd, updated_at:1, last_distilled_at:1, started_date:$started, transcript_bytes:1}' \
    >"$STATE/pending/$sid.json"
}

run_flush() {
  bash "$SCRIPTS/flush.sh" "$1" "$2" "$3" final >"$CASE_TMP/flush.out" 2>"$CASE_TMP/flush.err"
}

run_flush_mode() {
  bash "$SCRIPTS/flush.sh" "$1" "$2" "$3" "$4" >"$CASE_TMP/flush.out" 2>"$CASE_TMP/flush.err"
}

prompt_has() {
  grep -E -q -- "$1" "$RECORD/prompts.txt"
}

prompt_line() {
  grep -F -x -q -- "$1" "$RECORD/prompts.txt"
}

facts() {
  grep -E '^(Project key|Scopes|Reviewed PRs):' "$RECORD/prompts.txt" 2>/dev/null | head -n 6 | tr '\n' ' '
}

# other_case <path>
# Same path with the last component's letters flipped, for a case-insensitive volume.
other_case() {
  local path="$1" base flipped
  base=$(basename "$path")
  flipped=$(printf '%s' "$base" | tr '[:lower:][:upper:]' '[:upper:][:lower:]')
  printf '%s/%s\n' "$(dirname "$path")" "$flipped"
}

# same_place <a> <b>
# True when both paths exist and are the same directory (device and inode).
same_place() {
  local a="$1" b="$2" sa sb
  [ -e "$a" ] && [ -e "$b" ] || return 1
  if stat -f '%d:%i' "$a" >/dev/null 2>&1; then
    sa=$(stat -f '%d:%i' "$a")
    sb=$(stat -f '%d:%i' "$b")
  else
    sa=$(stat -c '%d:%i' "$a")
    sb=$(stat -c '%d:%i' "$b")
  fi
  [ "$sa" = "$sb" ]
}

# A review is filed from brief meta, not from the tool output. Flag order,
# --pr=, a missing tool_result, and a mixed-case URL all count. An is_error
# result does not, even when an older meta file exists. Scopes are the union
# of the first PR's project only.
reset_case
git_repo "$ROOT/elsewhere" 'git@github.com:example-org/somewhere-else.git'
write_meta example-org example-repo example-org/example-repo 6 apps/bare
write_meta Example-Org Example-Repo example-org/example-repo 7 apps/messaging
write_meta example-org example-repo example-org/example-repo 8 libs/other
write_meta example-org example-repo example-org/example-repo 9 apps/nope
write_meta example-org other-repo example-org/other-repo 3 libs/foreign
tx=$CASE_TMP/review.jsonl
write_tx "$tx"
{
  jq -nc --arg cmd 'node "/opt/plugin/dist/harvest.mjs" context --pr "example-org/example-repo#6"' '{
    type:"assistant",
    message:{role:"assistant",content:[{
      type:"tool_use", id:"r6", name:"Bash",
      input:{command:$cmd, description:"pull request context"}
    }]}
  }'
  review_call r7 'https://github.com/Example-Org/Example-Repo/pull/7' false
  review_call r9 'example-org/example-repo#9' true
  review_call r8 'example-org/example-repo#8' false eq
  review_call r3 'example-org/other-repo#3' false
} >>"$tx"
run_flush sid-review "$tx" "$ROOT/elsewhere"
rc=$?
if [ "$rc" -eq 0 ] \
  && prompt_line 'Project key: example-org/example-repo' \
  && prompt_line 'Scopes: apps/bare,apps/messaging,libs/other' \
  && prompt_line 'Reviewed PRs: example-org/example-repo#6,Example-Org/Example-Repo#7,example-org/example-repo#8,example-org/other-repo#3' \
  && ! grep -F -q '{{SCOPES}}' "$RECORD/prompts.txt" \
  && ! grep -F -q '{{REVIEWED}}' "$RECORD/prompts.txt" \
  && grep -F -q 'scopes/<scope>/README.md' "$RECORD/prompts.txt" \
  && grep -F -q 'in place' "$RECORD/prompts.txt" \
  && grep -F -q 'scopes/index.md' "$RECORD/prompts.txt" \
  && grep -F -q 'Never write a reviewed PR' "$RECORD/prompts.txt" \
  && [ -d "$VAULT/20-Projects/example-org/example-repo/sessions" ] \
  && [ ! -d "$VAULT/20-Projects/example-org/somewhere-else" ] \
  && [ ! -d "$VAULT/20-Projects/example-org/other-repo" ]; then
  ok "review-only session files under the first PR repo"
  ok "review scopes are the union inside that project"
  ok "distiller prompt names scope notes, daily update, and reviews"
else
  bad "review-only session files under the first PR repo" "$(facts)"
  bad "review scopes are the union inside that project" "rc=$rc"
  bad "distiller prompt names scope notes, daily update, and reviews" "$(facts)"
fi

# A bare --pr number is the brief's call. Owner and repo come from the meta
# file for this checkout's remote, not from another repo that reused the number.
reset_case
git_repo "$ROOT/mine" 'git@github.com:example-org/example-repo.git'
git_repo "$ROOT/elsewhere" 'git@github.com:example-org/somewhere-else.git'
write_meta example-org example-repo example-org/example-repo 42 apps/billing
write_meta acme shop acme/shop 42 apps/other
tx=$CASE_TMP/bare.jsonl
write_tx "$tx"
review_call r1 '42' false >>"$tx"
run_flush sid-bare "$tx" "$ROOT/mine"
if prompt_line 'Project key: example-org/example-repo' \
  && prompt_line 'Scopes: apps/billing' \
  && prompt_line 'Reviewed PRs: example-org/example-repo#42'; then
  ok "a bare PR number uses the brief meta for this checkout"
else
  bad "a bare PR number uses the brief meta for this checkout" "$(facts)"
fi
tx=$CASE_TMP/bare-other.jsonl
write_tx "$tx"
review_call r1 '42' false >>"$tx"
run_flush sid-bareother "$tx" "$ROOT/elsewhere"
if prompt_line 'Project key: example-org/somewhere-else' && prompt_line 'Reviewed PRs: '; then
  ok "a bare PR number does not use another repo's meta"
else
  bad "a bare PR number does not use another repo's meta" "$(facts)"
fi
tx=$CASE_TMP/bare-zero.jsonl
write_tx "$tx"
review_call r1 '01' false >>"$tx"
run_flush sid-barezero "$tx" "$ROOT/mine"
if prompt_line 'Reviewed PRs: '; then
  ok "a leading zero is not a bare PR number"
else
  bad "a leading zero is not a bare PR number" "$(facts)"
fi

# Spaces inside the stored repo are not a match, even in the owner's folder.
reset_case
git_repo "$ROOT/elsewhere" 'git@github.com:example-org/somewhere-else.git'
mkdir -p "$STATE/briefs/acme"
jq -n '{repo:" acme / shop ", key:"acme/shop", number:5, headSha:"abc", scopes:["apps/x"]}' \
  >"$STATE/briefs/acme/shop-5.meta.json"
tx=$CASE_TMP/spaced.jsonl
write_tx "$tx"
review_call r1 'acme/shop#5' false >>"$tx"
run_flush sid-spaced "$tx" "$ROOT/elsewhere"
if prompt_line 'Project key: example-org/somewhere-else' && prompt_line 'Reviewed PRs: '; then
  ok "a meta repo with internal spaces does not count"
else
  bad "a meta repo with internal spaces does not count" "$(facts)"
fi

# A meta file at the old flat path does not count.
reset_case
git_repo "$ROOT/elsewhere" 'git@github.com:example-org/somewhere-else.git'
mkdir -p "$STATE/briefs"
jq -n '{repo:"example-org/example-repo", key:"example-org/example-repo", number:7, headSha:"abc", scopes:["apps/messaging"]}' \
  >"$STATE/briefs/example-repo-7.meta.json"
tx=$CASE_TMP/flat.jsonl
write_tx "$tx"
review_call r1 'example-org/example-repo#7' false >>"$tx"
run_flush sid-flat "$tx" "$ROOT/elsewhere"
if prompt_line 'Project key: example-org/somewhere-else' && prompt_line 'Reviewed PRs: '; then
  ok "a brief meta outside briefs/<owner>/ does not count"
else
  bad "a brief meta outside briefs/<owner>/ does not count" "$(facts)"
fi

# An edit in the cwd repo beats a reviewed PR. A non-monorepo has no scope.
reset_case
git_repo "$ROOT/mine" 'git@github.com:example-org/example-repo.git'
write_meta example-org other-repo example-org/other-repo 3 apps/other
tx=$CASE_TMP/beat.jsonl
write_tx "$tx" "$(tool_edit e1 MultiEdit "$ROOT/mine/src/app.ts")"
review_call r1 'example-org/other-repo#3' false >>"$tx"
run_flush sid-beat "$tx" "$ROOT/mine"
if prompt_line 'Project key: example-org/example-repo' \
  && prompt_has '^Scopes:[[:space:]]*$' \
  && prompt_line 'Reviewed PRs: example-org/other-repo#3' \
  && [ -d "$VAULT/20-Projects/example-org/example-repo/sessions" ] \
  && [ ! -d "$VAULT/20-Projects/example-org/other-repo" ]; then
  ok "an edit in the cwd repo beats a reviewed PR"
else
  bad "an edit in the cwd repo beats a reviewed PR" "$(facts)"
fi

# A denied edit does not count, so the review decides.
reset_case
git_repo "$ROOT/mine" 'git@github.com:example-org/example-repo.git'
write_meta example-org other-repo example-org/other-repo 3 apps/other
tx=$CASE_TMP/denied.jsonl
write_tx "$tx" "$(tool_edit e1 Edit "$ROOT/mine/src/app.ts" true)"
review_call r1 'example-org/other-repo#3' false >>"$tx"
run_flush sid-denied "$tx" "$ROOT/mine"
if prompt_line 'Project key: example-org/other-repo' \
  && prompt_line 'Scopes: apps/other' \
  && prompt_line 'Reviewed PRs: example-org/other-repo#3'; then
  ok "a denied edit does not count"
else
  bad "a denied edit does not count" "$(facts)"
fi

# NotebookEdit counts notebook_path, not file_path.
reset_case
git_repo "$ROOT/mine" 'git@github.com:example-org/example-repo.git'
write_meta example-org other-repo example-org/other-repo 3 apps/other
tx=$CASE_TMP/nb.jsonl
write_tx "$tx" "$(tool_notebook n1 "$ROOT/mine/src/nb.ipynb")"
review_call r1 'example-org/other-repo#3' false >>"$tx"
run_flush sid-nb "$tx" "$ROOT/mine"
if prompt_line 'Project key: example-org/example-repo' \
  && prompt_line 'Reviewed PRs: example-org/other-repo#3'; then
  ok "NotebookEdit counts notebook_path"
else
  bad "NotebookEdit counts notebook_path" "$(facts)"
fi

# Edits inside the vault or the state dir do not count, so the review decides.
reset_case
git_repo "$ROOT/elsewhere" 'git@github.com:example-org/somewhere-else.git'
write_meta example-org example-repo example-org/example-repo 4 apps/messaging
tx=$CASE_TMP/vaulted.jsonl
write_tx "$tx" \
  "$(tool_edit e1 Write "$VAULT/MEMORY.md")" \
  "$(tool_edit e2 Edit "$STATE/pending/note.txt")"
review_call r1 'example-org/example-repo#4' false >>"$tx"
run_flush sid-vault "$tx" "$ROOT/elsewhere"
if prompt_line 'Project key: example-org/example-repo' \
  && prompt_line 'Scopes: apps/messaging' \
  && prompt_line 'Reviewed PRs: example-org/example-repo#4'; then
  ok "vault and state edits do not count as project edits"
else
  bad "vault and state edits do not count as project edits" "$(facts)"
fi

# A path outside any git repo does not count.
reset_case
git_repo "$ROOT/elsewhere" 'git@github.com:example-org/somewhere-else.git'
write_meta example-org example-repo example-org/example-repo 4 apps/messaging
tx=$CASE_TMP/tmped.jsonl
write_tx "$tx" "$(tool_edit e1 Edit /tmp/claude-vault-not-a-repo/note.txt)"
review_call r1 'example-org/example-repo#4' false >>"$tx"
run_flush sid-tmp "$tx" "$ROOT/elsewhere"
if prompt_line 'Project key: example-org/example-repo' \
  && prompt_line 'Reviewed PRs: example-org/example-repo#4'; then
  ok "an edit outside any git repo does not count"
else
  bad "an edit outside any git repo does not count" "$(facts)"
fi

# A symlink into the repo counts after the path is resolved.
reset_case
git_repo "$ROOT/mine" 'git@github.com:example-org/example-repo.git'
rm -f "$ROOT/mine-link"
ln -s "$ROOT/mine" "$ROOT/mine-link"
write_meta example-org other-repo example-org/other-repo 3 apps/other
tx=$CASE_TMP/link.jsonl
write_tx "$tx" "$(tool_edit e1 Edit "$ROOT/mine-link/src/a.ts")"
review_call r1 'example-org/other-repo#3' false >>"$tx"
run_flush sid-link "$tx" "$ROOT/mine"
if prompt_line 'Project key: example-org/example-repo' \
  && prompt_line 'Reviewed PRs: example-org/other-repo#3'; then
  ok "an edit through a symlink into the repo counts"
else
  bad "an edit through a symlink into the repo counts" "$(facts)"
fi

# Typed case that differs from the checkout still counts. The same difference
# under the vault or the state dir still does not.
reset_case
git_repo "$ROOT/mine" 'git@github.com:example-org/example-repo.git'
git_repo "$ROOT/elsewhere" 'git@github.com:example-org/somewhere-else.git'
write_meta example-org other-repo example-org/other-repo 3 apps/other
mine_alt=$(other_case "$ROOT/mine")
if same_place "$ROOT/mine" "$mine_alt"; then
  tx=$CASE_TMP/caseedit.jsonl
  write_tx "$tx" "$(tool_edit e1 Edit "$mine_alt/src/app.ts")"
  review_call r1 'example-org/other-repo#3' false >>"$tx"
  run_flush sid-case "$tx" "$ROOT/elsewhere"
  if prompt_line 'Project key: example-org/example-repo' \
    && prompt_line 'Reviewed PRs: example-org/other-repo#3'; then
    ok "an edit whose typed case differs from the checkout still counts"
  else
    bad "an edit whose typed case differs from the checkout still counts" "$(facts)"
  fi

  mkdir -p "$ROOT/mine/memvault" "$ROOT/mine/memstate/briefs/example-org" "$ROOT/mine/memstate/pending"
  vault_alt=$(other_case "$ROOT/mine/memvault")
  state_alt=$(other_case "$ROOT/mine/memstate")
  if same_place "$ROOT/mine/memvault" "$vault_alt" && same_place "$ROOT/mine/memstate" "$state_alt"; then
    jq -n --arg repo "example-org/other-repo" --arg key "example-org/other-repo" --argjson num 3 --arg scope "apps/other" \
      '{repo:$repo, key:$key, number:$num, headSha:"abc", scopes:[$scope]}' \
      >"$ROOT/mine/memstate/briefs/example-org/other-repo-3.meta.json"
    tx=$CASE_TMP/casevault.jsonl
    write_tx "$tx" \
      "$(tool_edit e1 Write "$vault_alt/MEMORY.md")" \
      "$(tool_edit e2 Edit "$state_alt/pending/note.txt")"
    review_call r1 'example-org/other-repo#3' false >>"$tx"
    old_vault=$VAULT_DIR
    old_state=$VAULT_STATE_DIR
    export VAULT_DIR="$ROOT/mine/memvault"
    export VAULT_STATE_DIR="$ROOT/mine/memstate"
    : >"$RECORD/prompts.txt"
    run_flush sid-casevault "$tx" "$ROOT/elsewhere"
    export VAULT_DIR="$old_vault"
    export VAULT_STATE_DIR="$old_state"
    if prompt_line 'Project key: example-org/other-repo' \
      && prompt_line 'Scopes: apps/other' \
      && prompt_line 'Reviewed PRs: example-org/other-repo#3'; then
      ok "a vault or state edit whose typed case differs is still excluded"
    else
      bad "a vault or state edit whose typed case differs is still excluded" "$(facts)"
    fi
  else
    bad "a vault or state edit whose typed case differs is still excluded" "case alias missing"
  fi
else
  ok "an edit whose typed case differs from the checkout still counts"
  ok "a vault or state edit whose typed case differs is still excluded"
fi

# Scope paths may contain @, +, and spaces. The flush prompt, the session-log
# frontmatter, and SessionStart all keep packages/@acme/messaging.
reset_case
git_repo "$ROOT/scoped" 'git@github.com:example-org/example-repo.git'
printf '%s\n' 'packages:' '  - "packages/*"' >"$ROOT/scoped/pnpm-workspace.yaml"
mkdir -p "$ROOT/scoped/packages/@acme/messaging/src" "$ROOT/scoped/apps/c++" "$ROOT/scoped/apps/my app"
printf '%s\n' '{}' >"$ROOT/scoped/packages/@acme/messaging/package.json"
printf '%s\n' '{}' >"$ROOT/scoped/apps/c++/package.json"
printf '%s\n' '{}' >"$ROOT/scoped/apps/my app/package.json"
tx=$CASE_TMP/scopes.jsonl
write_tx "$tx" \
  "$(tool_edit e1 Edit "$ROOT/scoped/packages/@acme/messaging/src/index.ts")" \
  "$(tool_edit e2 Edit "$ROOT/scoped/apps/c++/main.cpp")" \
  "$(tool_edit e3 Edit "$ROOT/scoped/apps/my app/main.ts")"
run_flush sid-scopes "$tx" "$ROOT/scoped"
if prompt_line 'Project key: example-org/example-repo' \
  && prompt_line 'Scopes: apps/c++,apps/my app,packages/@acme/messaging'; then
  ok "scope names keep @, +, and spaces through the flush prompt"
else
  bad "scope names keep @, +, and spaces through the flush prompt" "$(facts)"
fi

reset_case
proj="$VAULT/20-Projects/example-org/example-repo"
mkdir -p "$proj/sessions" "$proj/scopes/packages/@acme/messaging" "$proj/scopes/apps/my app"
printf '%s\n' 'PROJECT_README_MARKER' >"$proj/README.md"
printf '%s\n' 'AT_SCOPE_NOTE' >"$proj/scopes/packages/@acme/messaging/README.md"
printf '%s\n' 'SPACE_SCOPE_NOTE' >"$proj/scopes/apps/my app/README.md"
printf '%s\n' '---' 'title: At' 'type: session-log' 'scopes: [ "packages/@acme/messaging" ]' '---' 'AT_LOG' >"$proj/sessions/at.md"
printf '%s\n' '---' 'title: Extra' 'type: session-log' 'scopes: ["packages/@acme/messaging-extra"]' '---' 'EXTRA_LOG' >"$proj/sessions/extra.md"
printf '%s\n' '---' 'title: Space' 'type: session-log' 'scopes: ["apps/my app"]' '---' 'SPACE_LOG' >"$proj/sessions/space.md"
printf '%s\n' '---' 'title: New' 'type: session-log' 'scopes: []' '---' 'UNSCOPED_NEW' >"$proj/sessions/new.md"
touch -t 202001010101 "$proj/sessions/space.md"
touch -t 202001020101 "$proj/sessions/at.md"
touch -t 202001030101 "$proj/sessions/extra.md"
touch -t 202001040101 "$proj/sessions/new.md"
run_hook session-start.sh sid-at "$ROOT/scoped/packages/@acme/messaging" ""
ctx=$(jq -r '.hookSpecificOutput.additionalContext' "$CASE_TMP/out")
if printf '%s\n' "$ctx" | grep -F -q 'AT_SCOPE_NOTE' \
  && printf '%s\n' "$ctx" | grep -F -q 'Current project: example-org/example-repo (packages/@acme/messaging)' \
  && printf '%s\n' "$ctx" | grep -F -q 'AT_LOG' \
  && ! printf '%s\n' "$ctx" | grep -F -q 'PROJECT_README_MARKER' \
  && ! printf '%s\n' "$ctx" | grep -F -q 'EXTRA_LOG' \
  && ! printf '%s\n' "$ctx" | grep -F -q 'SPACE_LOG' \
  && ! printf '%s\n' "$ctx" | grep -F -q 'UNSCOPED_NEW'; then
  ok "SessionStart reads a scope named packages/@acme/messaging"
else
  bad "SessionStart reads a scope named packages/@acme/messaging" \
    "$(printf '%s\n' "$ctx" | grep -E 'MARKER|Current project|_LOG' | head -n 16)"
fi
run_hook session-start.sh sid-space "$ROOT/scoped/apps/my app" ""
ctx=$(jq -r '.hookSpecificOutput.additionalContext' "$CASE_TMP/out")
if printf '%s\n' "$ctx" | grep -F -q 'SPACE_SCOPE_NOTE' \
  && printf '%s\n' "$ctx" | grep -F -q 'Current project: example-org/example-repo (apps/my app)' \
  && printf '%s\n' "$ctx" | grep -F -q 'SPACE_LOG' \
  && ! printf '%s\n' "$ctx" | grep -F -q 'PROJECT_README_MARKER' \
  && ! printf '%s\n' "$ctx" | grep -F -q 'UNSCOPED_NEW' \
  && ! printf '%s\n' "$ctx" | grep -F -q 'AT_LOG'; then
  ok "SessionStart keeps spaces inside a scope name"
else
  bad "SessionStart keeps spaces inside a scope name" \
    "$(printf '%s\n' "$ctx" | grep -E 'MARKER|Current project|_LOG' | head -n 16)"
fi

# A non-object content entry must not abort the scan, and "&", ";", and "|"
# inside quotes must not end the harvest command.
reset_case
git_repo "$ROOT/mine" 'git@github.com:example-org/example-repo.git'
git_repo "$ROOT/elsewhere" 'git@github.com:example-org/somewhere-else.git'
tx=$CASE_TMP/stray.jsonl
write_tx "$tx" "$(tool_edit e1 Edit "$ROOT/mine/src/app.ts")"
jq -nc '{type:"system",message:{role:"system",content:["stray"]}}' >>"$tx"
run_flush sid-stray "$tx" "$ROOT/elsewhere"
if prompt_line 'Project key: example-org/example-repo' \
  && prompt_has '^Reviewed PRs:[[:space:]]*$'; then
  ok "a non-object transcript entry does not drop the other tool calls"
else
  bad "a non-object transcript entry does not drop the other tool calls" "$(facts)"
fi

# A bare string in an assistant content array must not abort condensing.
# The string and the other text both reach the distiller.
reset_case
tx=$CASE_TMP/bare.jsonl
jq -nc '{type:"user",message:{role:"user",content:[{type:"text",text:"USER_NOTE"}]}}' >"$tx"
jq -nc '{type:"assistant",message:{role:"assistant",content:["BARE_NOTE", {"type":"text","text":"KEPT_NOTE"}]}}' >>"$tx"
run_flush sid-bare "$tx" "$CASE_TMP"
if [ "$(claude_calls)" -ge 1 ] \
  && [ -f "$RECORD/transcript.txt" ] \
  && grep -F -q 'USER_NOTE' "$RECORD/transcript.txt" \
  && grep -F -q 'BARE_NOTE' "$RECORD/transcript.txt" \
  && grep -F -q 'KEPT_NOTE' "$RECORD/transcript.txt"; then
  ok "a bare string in assistant content still condenses"
else
  shown=""
  [ -f "$RECORD/transcript.txt" ] && shown=$(tr '\n' ' ' <"$RECORD/transcript.txt")
  bad "a bare string in assistant content still condenses" "calls=$(claude_calls) $shown"
fi

# A top-level non-object JSONL line must not abort the edit and review scan.
reset_case
git_repo "$ROOT/mine" 'git@github.com:example-org/example-repo.git'
git_repo "$ROOT/elsewhere" 'git@github.com:example-org/somewhere-else.git'
write_meta example-org other-repo example-org/other-repo 3 apps/other
tx=$CASE_TMP/topline.jsonl
write_tx "$tx" "$(tool_edit e1 Edit "$ROOT/mine/src/app.ts")"
printf '%s\n' '"bare line"' '123' '[]' >>"$tx"
review_call r1 'example-org/other-repo#3' false >>"$tx"
run_flush sid-topline "$tx" "$ROOT/elsewhere"
if prompt_line 'Project key: example-org/example-repo' \
  && prompt_line 'Reviewed PRs: example-org/other-repo#3'; then
  ok "a non-object JSONL line does not drop edits and reviews"
else
  bad "a non-object JSONL line does not drop edits and reviews" "$(facts)"
fi

# A scope with an apostrophe or an empty segment is not a scope name.
reset_case
git_repo "$ROOT/elsewhere" 'git@github.com:example-org/somewhere-else.git'
mkdir -p "$STATE/briefs/example-org"
jq -n --arg repo "example-org/example-repo" --arg key "example-org/example-repo" --argjson num 4 \
  --arg a "apps/o'connor" --arg b "apps//web" --arg c "apps/ok" \
  '{repo:$repo, key:$key, number:$num, headSha:"abc", scopes:[$a,$b,$c]}' \
  >"$STATE/briefs/example-org/example-repo-4.meta.json"
tx=$CASE_TMP/badscopes.jsonl
write_tx "$tx"
review_call r1 'example-org/example-repo#4' false >>"$tx"
run_flush sid-badscopes "$tx" "$ROOT/elsewhere"
if prompt_line 'Project key: example-org/example-repo' \
  && prompt_line 'Scopes: apps/ok' \
  && prompt_line 'Reviewed PRs: example-org/example-repo#4'; then
  ok "a scope with an apostrophe or an empty segment is dropped"
else
  bad "a scope with an apostrophe or an empty segment is dropped" "$(facts)"
fi

reset_case
git_repo "$ROOT/elsewhere" 'git@github.com:example-org/somewhere-else.git'
write_meta acme shop acme/shop 42 apps/shop
tx=$CASE_TMP/amp.jsonl
write_tx "$tx"
jq -nc --arg cmd 'node "/opt/plugin/dist/harvest.mjs" --vault "/tmp/a&b;c|d" --pr "acme/shop#42" context' '{
  type:"assistant",
  message:{role:"assistant",content:[{
    type:"tool_use", id:"r1", name:"Bash",
    input:{command:$cmd, description:"pull request context"}
  }]}
}' >>"$tx"
jq -nc '{
  type:"user",
  message:{role:"user",content:[{
    type:"tool_result", tool_use_id:"r1", is_error:false, content:"ok"
  }]}
}' >>"$tx"
run_flush sid-amp "$tx" "$ROOT/elsewhere"
if prompt_line 'Project key: acme/shop' \
  && prompt_line 'Scopes: apps/shop' \
  && prompt_line 'Reviewed PRs: acme/shop#42'; then
  ok "a --pr after a quoted ampersand still counts"
else
  bad "a --pr after a quoted ampersand still counts" "$(facts)"
fi

# The project is the repo with the most edited paths.
reset_case
git_repo "$ROOT/big" 'git@github.com:example-org/big-repo.git'
git_repo "$ROOT/small" 'git@github.com:example-org/small-repo.git'
tx=$CASE_TMP/most.jsonl
write_tx "$tx" \
  "$(tool_edit e1 Edit "$ROOT/big/a.ts")" \
  "$(tool_edit e2 Edit "$ROOT/big/b.ts")" \
  "$(tool_edit e3 Edit "$ROOT/small/c.ts")"
run_flush sid-most "$tx" "$ROOT/small"
if prompt_line 'Project key: example-org/big-repo'; then
  ok "the project is the repo with the most edited paths"
else
  bad "the project is the repo with the most edited paths" "$(facts)"
fi

# A tie goes to the cwd repo.
reset_case
git_repo "$ROOT/big" 'git@github.com:example-org/big-repo.git'
git_repo "$ROOT/small" 'git@github.com:example-org/small-repo.git'
tx=$CASE_TMP/tiecwd.jsonl
write_tx "$tx" \
  "$(tool_edit e1 Edit "$ROOT/big/a.ts")" \
  "$(tool_edit e2 Edit "$ROOT/small/c.ts")"
run_flush sid-tiecwd "$tx" "$ROOT/small"
if prompt_line 'Project key: example-org/small-repo'; then
  ok "an edit tie goes to the cwd repo"
else
  bad "an edit tie goes to the cwd repo" "$(facts)"
fi

# A tie that does not include the cwd goes to the first edited repo.
reset_case
git_repo "$ROOT/big" 'git@github.com:example-org/big-repo.git'
git_repo "$ROOT/small" 'git@github.com:example-org/small-repo.git'
git_repo "$ROOT/third" 'git@github.com:example-org/third-repo.git'
tx=$CASE_TMP/tiefirst.jsonl
write_tx "$tx" \
  "$(tool_edit e1 Edit "$ROOT/big/a.ts")" \
  "$(tool_edit e2 Edit "$ROOT/small/c.ts")"
run_flush sid-tiefirst "$tx" "$ROOT/third"
if prompt_line 'Project key: example-org/big-repo'; then
  ok "an edit tie without the cwd goes to the first edited repo"
else
  bad "an edit tie without the cwd goes to the first edited repo" "$(facts)"
fi

# The last project is its own file. A later flush moves the one session log.
reset_case
git_repo "$ROOT/mine" 'git@github.com:example-org/example-repo.git'
tx=$CASE_TMP/move.jsonl
write_tx "$tx"
write_bc move0001 "$tx" "$ROOT/mine" 1999-01-02
mkdir -p "$VAULT/20-Projects/example-org/somewhere-else/sessions"
printf '%s\n' 'MOVED_LOG' >"$VAULT/20-Projects/example-org/somewhere-else/sessions/1999-01-02-move0001.md"
printf '%s\n' 'example-org/somewhere-else' >"$STATE/pending/move0001.project"
run_flush_mode move0001 "$tx" "$ROOT/mine" periodic
if [ "$(tr -d '[:space:]' <"$STATE/pending/move0001.project")" = "example-org/example-repo" ] \
  && [ -f "$VAULT/20-Projects/example-org/example-repo/sessions/1999-01-02-move0001.md" ] \
  && grep -F -q 'MOVED_LOG' "$VAULT/20-Projects/example-org/example-repo/sessions/1999-01-02-move0001.md" \
  && [ ! -f "$VAULT/20-Projects/example-org/somewhere-else/sessions/1999-01-02-move0001.md" ] \
  && [ -f "$STATE/pending/move0001.json" ]; then
  ok "a changed project moves the session log before distill"
else
  bad "a changed project moves the session log before distill" "$(facts)"
fi
run_flush_mode move0001 "$tx" "$ROOT/mine" final
if [ ! -f "$STATE/pending/move0001.project" ] \
  && [ ! -f "$STATE/pending/move0001.json" ] \
  && grep -F -q 'MOVED_LOG' "$VAULT/20-Projects/example-org/example-repo/sessions/1999-01-02-move0001.md"; then
  ok "the final flush removes the project file with the breadcrumb"
else
  bad "the final flush removes the project file with the breadcrumb"
fi

# A one-segment pending key is the old layout. It is not a folder to move from.
reset_case
git_repo "$ROOT/mine" 'git@github.com:example-org/example-repo.git'
tx=$CASE_TMP/oldlayout.jsonl
write_tx "$tx"
write_bc oldlay01 "$tx" "$ROOT/mine" 1999-01-02
mkdir -p "$VAULT/20-Projects/example-repo/sessions" "$VAULT/20-Projects/sessions"
printf '%s\n' 'OLD_LAYOUT' >"$VAULT/20-Projects/example-repo/sessions/1999-01-02-oldlay01.md"
printf '%s\n' 'TRAVERSAL' >"$VAULT/20-Projects/sessions/1999-01-02-oldlay01.md"
printf '%s\n' 'example-repo' >"$STATE/pending/oldlay01.project"
run_flush_mode oldlay01 "$tx" "$ROOT/mine" periodic
if grep -F -x -q 'OLD_LAYOUT' "$VAULT/20-Projects/example-repo/sessions/1999-01-02-oldlay01.md" \
  && grep -F -x -q 'TRAVERSAL' "$VAULT/20-Projects/sessions/1999-01-02-oldlay01.md" \
  && [ "$(tr -d '[:space:]' <"$STATE/pending/oldlay01.project")" = "example-org/example-repo" ]; then
  ok "a one-segment project key is not a path"
else
  bad "a one-segment project key is not a path"
fi
# example-org/.. is one slash, so the segment check is what rejects it.
# Unguarded, 20-Projects/example-org/../sessions/<file> is the TRAVERSAL decoy.
printf '%s\n' 'example-org/..' >"$STATE/pending/oldlay01.project"
run_flush_mode oldlay01 "$tx" "$ROOT/mine" periodic
if grep -F -x -q 'TRAVERSAL' "$VAULT/20-Projects/sessions/1999-01-02-oldlay01.md" \
  && [ "$(tr -d '[:space:]' <"$STATE/pending/oldlay01.project")" = "example-org/example-repo" ]; then
  ok "a project key with dotdot is not a path"
else
  bad "a project key with dotdot is not a path"
fi

# A log already at the destination stays put.
reset_case
git_repo "$ROOT/mine" 'git@github.com:example-org/example-repo.git'
tx=$CASE_TMP/keep.jsonl
write_tx "$tx"
write_bc keep0001 "$tx" "$ROOT/mine" 1999-01-02
mkdir -p "$VAULT/20-Projects/example-org/somewhere-else/sessions" "$VAULT/20-Projects/example-org/example-repo/sessions"
printf '%s\n' 'STAY_OLD' >"$VAULT/20-Projects/example-org/somewhere-else/sessions/1999-01-02-keep0001.md"
printf '%s\n' 'KEEP_NEW' >"$VAULT/20-Projects/example-org/example-repo/sessions/1999-01-02-keep0001.md"
printf '%s\n' 'example-org/somewhere-else' >"$STATE/pending/keep0001.project"
run_flush_mode keep0001 "$tx" "$ROOT/mine" periodic
if grep -F -x -q 'KEEP_NEW' "$VAULT/20-Projects/example-org/example-repo/sessions/1999-01-02-keep0001.md" \
  && grep -F -x -q 'STAY_OLD' "$VAULT/20-Projects/example-org/somewhere-else/sessions/1999-01-02-keep0001.md" \
  && [ "$(tr -d '[:space:]' <"$STATE/pending/keep0001.project")" = "example-org/example-repo" ]; then
  ok "a session log is not moved when the destination exists"
else
  bad "a session log is not moved when the destination exists"
fi

reset_case
printf '%s\n' 'example-org/example-repo' >"$STATE/pending/sid-missing.project"
printf '{}\n' >"$STATE/pending/sid-missing.json"
bash "$SCRIPTS/flush.sh" sid-missing "$ROOT/no-such.jsonl" "$ROOT" final >"$CASE_TMP/flush.out" 2>"$CASE_TMP/flush.err"
if [ ! -f "$STATE/pending/sid-missing.project" ] && [ ! -f "$STATE/pending/sid-missing.json" ]; then
  ok "final flush drops the project file with a missing transcript"
else
  bad "final flush drops the project file with a missing transcript"
fi

# Edits inside a monorepo: the winning repo, scopes of its edited paths.
IDENT_TREE=$REPO/test/fixtures/project-identity/tree
IDENT_TSV=$REPO/test/fixtures/project-identity/scopes.tsv
MONO=$ROOT/mono
SCOPE_REL=""
SCOPE_NAME=""
SCOPE_REL2=""
SCOPE_NAME2=""
if [ -d "$IDENT_TREE" ] && [ -f "$IDENT_TSV" ]; then
  rm -rf "$MONO"
  mkdir -p "$MONO"
  cp -R "$IDENT_TREE/." "$MONO/"
  git -C "$MONO" init -q
  git -C "$MONO" add -A
  GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.com \
    GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.com \
    git -C "$MONO" commit -q -m t
  git -C "$MONO" remote add origin 'git@github.com:example-org/example-repo.git'
  while IFS=$'\t' read -r which rel scope; do
    case "$which" in
      ''|\#*) continue ;;
    esac
    [ "$which" = "tree" ] || continue
    scope=${scope%$'\r'}
    rel=${rel%$'\r'}
    [ -n "$scope" ] || continue
    case "$rel" in
      *.*)
        if [ -z "$SCOPE_REL" ]; then
          SCOPE_REL=$rel
          SCOPE_NAME=$scope
        elif [ "$scope" != "$SCOPE_NAME" ] && [ -z "$SCOPE_REL2" ]; then
          SCOPE_REL2=$rel
          SCOPE_NAME2=$scope
          break
        fi
        ;;
    esac
  done <"$IDENT_TSV"
fi

if [ -z "$SCOPE_NAME" ] || [ ! -d "$MONO/$SCOPE_NAME" ]; then
  bad "edit session in a monorepo uses the cwd repo and its scopes" "identity fixture missing or scope dir $SCOPE_NAME absent"
  bad "a deleted file still has a scope" "identity fixture missing"
  bad "session with no edits or reviews uses the cwd scope" "identity fixture missing"
  bad "SessionStart injects the scope note and scoped logs" "identity fixture missing"
  bad "SessionStart falls back to newest logs when none match the scope" "identity fixture missing"
  bad "SessionStart does not pad one scoped log with an unscoped log" "identity fixture missing"
  bad "SessionStart injects the project README when the scope note is missing" "identity fixture missing"
  bad "SessionStart reads only the newest 50 session logs" "identity fixture missing"
else
  if [ -n "$SCOPE_NAME2" ]; then
    EXPECT_SCOPES=$(printf '%s\n%s\n' "$SCOPE_NAME" "$SCOPE_NAME2" | LC_ALL=C sort -u | awk 'BEGIN { o = "" } { if (o == "") o = $0; else o = o "," $0 } END { print o }')
  else
    EXPECT_SCOPES=$SCOPE_NAME
  fi
  reset_case
  mkdir -p "$MONO/$(dirname "$SCOPE_REL")"
  if [ -n "$SCOPE_REL2" ]; then
    mkdir -p "$MONO/$(dirname "$SCOPE_REL2")"
  fi
  write_meta example-org other-repo example-org/other-repo 9 libs/other
  tx=$CASE_TMP/mono.jsonl
  write_tx "$tx" \
    "$(tool_edit e1 Edit "$MONO/$SCOPE_REL")" \
    "$(tool_edit e2 Write "$MONO/${SCOPE_REL2:-$SCOPE_REL}")" \
    "$(tool_edit e3 Edit "$MONO/node_modules/left-pad/index.js")" \
    "$(tool_edit e4 Write "$ROOT/outside.txt")"
  review_call r1 'example-org/other-repo#9' false >>"$tx"
  run_flush sid-mono "$tx" "$MONO"
  if prompt_line 'Project key: example-org/example-repo' \
    && grep -F -x -q "Scopes: ${EXPECT_SCOPES}" "$RECORD/prompts.txt" \
    && prompt_line 'Reviewed PRs: example-org/other-repo#9' \
    && [ -d "$VAULT/20-Projects/example-org/example-repo/sessions" ] \
    && [ ! -d "$VAULT/20-Projects/example-org/other-repo" ]; then
    ok "edit session in a monorepo uses the cwd repo and its scopes"
  else
    bad "edit session in a monorepo uses the cwd repo and its scopes" "$(facts)"
  fi

  reset_case
  tx=$CASE_TMP/gone.jsonl
  write_tx "$tx" "$(tool_edit e1 Edit "$MONO/$SCOPE_NAME/missing/no-such.ts")"
  run_flush sid-gone "$tx" "$MONO"
  if prompt_line 'Project key: example-org/example-repo' \
    && grep -F -x -q "Scopes: ${SCOPE_NAME}" "$RECORD/prompts.txt" \
    && prompt_has '^Reviewed PRs:[[:space:]]*$'; then
    ok "a deleted file still has a scope"
  else
    bad "a deleted file still has a scope" "$(facts)"
  fi

  reset_case
  tx=$CASE_TMP/plain.jsonl
  write_tx "$tx"
  run_flush sid-plain "$tx" "$MONO/$SCOPE_NAME"
  if prompt_line 'Project key: example-org/example-repo' \
    && grep -F -x -q "Scopes: ${SCOPE_NAME}" "$RECORD/prompts.txt" \
    && prompt_has '^Reviewed PRs:[[:space:]]*$'; then
    ok "session with no edits or reviews uses the cwd scope"
  else
    bad "session with no edits or reviews uses the cwd scope" "$(facts)"
  fi

  reset_case
  proj="$VAULT/20-Projects/example-org/example-repo"
  mkdir -p "$proj/sessions" "$proj/scopes/$SCOPE_NAME" "$proj/$SCOPE_NAME"
  printf 'PROJECT_README_MARKER\n' >"$proj/README.md"
  printf 'SCOPE_README_MARKER\n' >"$proj/scopes/$SCOPE_NAME/README.md"
  printf 'DECOY_MARKER\n' >"$proj/$SCOPE_NAME/README.md"
  printf '%s\n' '---' 'title: Unscoped' 'type: session-log' 'scopes: []' '---' 'UNSCOPED_MARKER' >"$proj/sessions/unscoped.md"
  printf '%s\n' '---' 'title: Scope A' 'type: session-log' "scopes: [\"$SCOPE_NAME\"]" '---' 'SCOPE_A_MARKER' >"$proj/sessions/scope-a.md"
  printf '%s\n' '---' 'title: Other' 'type: session-log' 'scopes: ["libs/not-this"]' '---' 'OTHER_MARKER' >"$proj/sessions/other.md"
  printf '%s\n' '---' 'title: Scope B' 'type: session-log' "scopes: [\"$SCOPE_NAME\", \"libs/not-this\"]" '---' 'SCOPE_B_MARKER' >"$proj/sessions/scope-b.md"
  printf '%s\n' '---' 'title: Admin' 'type: session-log' "scopes: [\"${SCOPE_NAME}-admin\"]" '---' 'ADMIN_MARKER' >"$proj/sessions/admin.md"
  printf '%s\n' '---' 'title: Conflict' 'type: session-log' "scopes: [\"$SCOPE_NAME\"]" '---' 'CONFLICT_MARKER' >"$proj/sessions/scope-b 2.md"
  touch -t 202001010101 "$proj/sessions/scope-b.md"
  touch -t 202001020101 "$proj/sessions/other.md"
  touch -t 202001030101 "$proj/sessions/scope-a.md"
  touch -t 202001040101 "$proj/sessions/unscoped.md"
  touch -t 202001060101 "$proj/sessions/admin.md"
  touch -t 202001070101 "$proj/sessions/scope-b 2.md"
  run_hook session-start.sh sid-scope "$MONO/$SCOPE_NAME" ""
  ctx=$(jq -r '.hookSpecificOutput.additionalContext' "$CASE_TMP/out")
  if printf '%s\n' "$ctx" | grep -F -q 'SCOPE_README_MARKER' \
    && printf '%s\n' "$ctx" | grep -F -q "Current project: example-org/example-repo ($SCOPE_NAME)" \
    && printf '%s\n' "$ctx" | grep -F -q 'SCOPE_A_MARKER' \
    && printf '%s\n' "$ctx" | grep -F -q 'SCOPE_B_MARKER' \
    && ! printf '%s\n' "$ctx" | grep -F -q 'PROJECT_README_MARKER' \
    && ! printf '%s\n' "$ctx" | grep -F -q 'DECOY_MARKER' \
    && ! printf '%s\n' "$ctx" | grep -F -q 'UNSCOPED_MARKER' \
    && ! printf '%s\n' "$ctx" | grep -F -q 'OTHER_MARKER' \
    && ! printf '%s\n' "$ctx" | grep -F -q 'ADMIN_MARKER' \
    && ! printf '%s\n' "$ctx" | grep -F -q 'CONFLICT_MARKER'; then
    ok "SessionStart injects the scope note and scoped logs"
  else
    bad "SessionStart injects the scope note and scoped logs" "$(printf '%s\n' "$ctx" | grep -E 'MARKER|Current project' | head -n 16)"
  fi

  reset_case
  mkdir -p "$proj/sessions" "$proj/scopes/$SCOPE_NAME"
  printf 'PROJECT_README_MARKER\n' >"$proj/README.md"
  printf 'SCOPE_README_MARKER\n' >"$proj/scopes/$SCOPE_NAME/README.md"
  printf '%s\n' '---' 'title: New' 'type: session-log' 'scopes: []' '---' 'FALLBACK_NEW' >"$proj/sessions/new.md"
  printf '%s\n' '---' 'title: Old' 'type: session-log' 'scopes: ["libs/not-this"]' '---' 'FALLBACK_OLD' >"$proj/sessions/old.md"
  touch -t 202001010101 "$proj/sessions/old.md"
  touch -t 202001020101 "$proj/sessions/new.md"
  run_hook session-start.sh sid-fall "$MONO/$SCOPE_NAME" ""
  ctx=$(jq -r '.hookSpecificOutput.additionalContext' "$CASE_TMP/out")
  if printf '%s\n' "$ctx" | grep -F -q 'SCOPE_README_MARKER' \
    && printf '%s\n' "$ctx" | grep -F -q 'FALLBACK_NEW' \
    && printf '%s\n' "$ctx" | grep -F -q 'FALLBACK_OLD' \
    && ! printf '%s\n' "$ctx" | grep -F -q 'PROJECT_README_MARKER'; then
    ok "SessionStart falls back to newest logs when none match the scope"
  else
    bad "SessionStart falls back to newest logs when none match the scope" "$(printf '%s\n' "$ctx" | grep -E 'FALLBACK|MARKER|Current project' | head -n 8)"
  fi

  reset_case
  mkdir -p "$proj/sessions" "$proj/scopes/$SCOPE_NAME"
  printf 'PROJECT_README_MARKER\n' >"$proj/README.md"
  printf 'SCOPE_README_MARKER\n' >"$proj/scopes/$SCOPE_NAME/README.md"
  printf '%s\n' '---' 'title: Only' 'type: session-log' "scopes: [\"$SCOPE_NAME\"]" '---' 'ONLY_SCOPE' >"$proj/sessions/only.md"
  printf '%s\n' '---' 'title: Newer' 'type: session-log' 'scopes: []' '---' 'NEWER_UNSCOPED' >"$proj/sessions/newer.md"
  touch -t 202001010101 "$proj/sessions/only.md"
  touch -t 202001020101 "$proj/sessions/newer.md"
  run_hook session-start.sh sid-one "$MONO/$SCOPE_NAME" ""
  ctx=$(jq -r '.hookSpecificOutput.additionalContext' "$CASE_TMP/out")
  if printf '%s\n' "$ctx" | grep -F -q 'ONLY_SCOPE' \
    && printf '%s\n' "$ctx" | grep -F -q 'SCOPE_README_MARKER' \
    && ! printf '%s\n' "$ctx" | grep -F -q 'NEWER_UNSCOPED' \
    && ! printf '%s\n' "$ctx" | grep -F -q 'PROJECT_README_MARKER'; then
    ok "SessionStart does not pad one scoped log with an unscoped log"
  else
    bad "SessionStart does not pad one scoped log with an unscoped log" "$(printf '%s\n' "$ctx" | grep -E 'ONLY_SCOPE|NEWER_UNSCOPED|MARKER|Current project' | head -n 8)"
  fi

  reset_case
  mkdir -p "$proj/sessions"
  printf 'PROJECT_README_MARKER\n' >"$proj/README.md"
  printf '%s\n' '---' 'title: Scoped' 'type: session-log' "scopes: [\"$SCOPE_NAME\"]" '---' 'NOREADME_SCOPE' >"$proj/sessions/scoped.md"
  printf '%s\n' '---' 'title: Newer' 'type: session-log' 'scopes: []' '---' 'NOREADME_NEW' >"$proj/sessions/newer.md"
  touch -t 202001010101 "$proj/sessions/scoped.md"
  touch -t 202001020101 "$proj/sessions/newer.md"
  run_hook session-start.sh sid-noreadme "$MONO/$SCOPE_NAME" ""
  ctx=$(jq -r '.hookSpecificOutput.additionalContext' "$CASE_TMP/out")
  if printf '%s\n' "$ctx" | grep -F -q 'PROJECT_README_MARKER' \
    && printf '%s\n' "$ctx" | grep -F -q 'NOREADME_SCOPE' \
    && ! printf '%s\n' "$ctx" | grep -F -q 'NOREADME_NEW' \
    && ! printf '%s\n' "$ctx" | grep -F -q 'SCOPE_README_MARKER'; then
    ok "SessionStart injects the project README when the scope note is missing"
  else
    bad "SessionStart injects the project README when the scope note is missing" "$(printf '%s\n' "$ctx" | grep -E 'NOREADME|MARKER|Current project' | head -n 8)"
  fi

  reset_case
  mkdir -p "$proj/sessions" "$proj/scopes/$SCOPE_NAME"
  printf 'SCOPE_README_MARKER\n' >"$proj/scopes/$SCOPE_NAME/README.md"
  printf '%s\n' '---' 'title: Old A' 'type: session-log' "scopes: [\"$SCOPE_NAME\"]" '---' 'OLD50_A' >"$proj/sessions/old-a.md"
  printf '%s\n' '---' 'title: Old B' 'type: session-log' "scopes: [\"$SCOPE_NAME\"]" '---' 'OLD50_B' >"$proj/sessions/old-b.md"
  touch -t 202001010101 "$proj/sessions/old-a.md"
  touch -t 202001010102 "$proj/sessions/old-b.md"
  bulk_i=0
  while [ "$bulk_i" -lt 50 ]; do
    if [ "$bulk_i" -eq 49 ]; then
      bulk_marker=NEW50_A
    elif [ "$bulk_i" -eq 48 ]; then
      bulk_marker=NEW50_B
    else
      bulk_marker="BULK$bulk_i"
    fi
    printf '%s\n' '---' 'title: Bulk' 'type: session-log' 'scopes: []' '---' "$bulk_marker" >"$proj/sessions/bulk-$bulk_i.md"
    printf -v bulk_stamp '2022030100%02d' "$bulk_i"
    touch -t "$bulk_stamp" "$proj/sessions/bulk-$bulk_i.md"
    bulk_i=$((bulk_i + 1))
  done
  run_hook session-start.sh sid-fifty "$MONO/$SCOPE_NAME" ""
  ctx=$(jq -r '.hookSpecificOutput.additionalContext' "$CASE_TMP/out")
  if printf '%s\n' "$ctx" | grep -F -q 'NEW50_A' \
    && printf '%s\n' "$ctx" | grep -F -q 'NEW50_B' \
    && ! printf '%s\n' "$ctx" | grep -F -q 'OLD50_A' \
    && ! printf '%s\n' "$ctx" | grep -F -q 'OLD50_B'; then
    ok "SessionStart reads only the newest 50 session logs"
  else
    bad "SessionStart reads only the newest 50 session logs" "$(printf '%s\n' "$ctx" | grep -E 'NEW50|OLD50' | head -n 8)"
  fi
fi

# --- real claude: --tools "" on stdin returns a JSON .result ----------------
# One haiku call. Same flags as the lens classifier. Hooks in ~/.claude stay off.

if [ -n "$REAL_CLAUDE" ] && [ -x "$REAL_CLAUDE" ]; then
  reset_case
  cat >"$CASE_TMP/smoke-prompt.txt" <<'EOF'
Reply with the single word ok.
<batch-input>
{"repo":"smoke","prs":[]}
</batch-input>
EOF
  HOME="$REAL_HOME" VAULT_LOGGER_ACTIVE=1 "$REAL_CLAUDE" -p \
    --model haiku \
    --tools "" \
    --output-format json \
    --safe-mode \
    --setting-sources '' \
    --strict-mcp-config \
    --mcp-config '{"mcpServers":{}}' \
    --no-session-persistence \
    <"$CASE_TMP/smoke-prompt.txt" >"$CASE_TMP/real.out" 2>"$CASE_TMP/real.err" &
  real_pid=$!
  real_i=0
  while [ "$real_i" -lt 90 ]; do
    if ! kill -0 "$real_pid" 2>/dev/null; then
      break
    fi
    sleep 1
    real_i=$((real_i + 1))
  done
  if kill -0 "$real_pid" 2>/dev/null; then
    kill "$real_pid" 2>/dev/null || true
    wait "$real_pid" 2>/dev/null || true
    bad "real claude smoke test timed out"
  else
    wait "$real_pid" 2>/dev/null || true
    if jq -e '.result | type == "string" and length > 0' "$CASE_TMP/real.out" >/dev/null 2>&1; then
      ok "real claude --tools \"\" on stdin returns .result"
    else
      bad "real claude --tools \"\" on stdin returns .result" \
        "$(head -c 240 "$CASE_TMP/real.err" 2>/dev/null)"
    fi
  fi
else
  bad "real claude --tools \"\" on stdin returns .result" "claude binary not found"
fi

# --- nothing outside the temp root ------------------------------------------

after_settings=$(mtime_of "$REAL_HOME/.claude/settings.json")
after_hooks=$(mtime_of "$REAL_HOME/.claude/hooks")
after_vault=$(mtime_of "$REAL_HOME/.claude/vault")
if [ "$BEFORE_SETTINGS" = "$after_settings" ] && [ "$BEFORE_HOOKS" = "$after_hooks" ] && [ "$BEFORE_VAULT" = "$after_vault" ]; then
  ok "real ~/.claude settings, hooks, and vault were not touched"
else
  bad "real ~/.claude settings, hooks, and vault were not touched" \
    "settings $BEFORE_SETTINGS->$after_settings hooks $BEFORE_HOOKS->$after_hooks vault $BEFORE_VAULT->$after_vault"
fi

rm -rf "$ROOT"

printf '\n%d passed, %d failed\n' "$PASS" "$FAIL"
if [ "$FAIL" -ne 0 ]; then
  exit 1
fi
exit 0
