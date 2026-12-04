#!/usr/bin/env bash
# Identity fixtures for the vault project key and monorepo scope.
# Reads the same tables as harvest/test/identity. Does not touch the hook suite.
set -uo pipefail

REPO=$(cd "$(dirname "$0")/../.." && pwd)
FIX=$REPO/test/fixtures/project-identity
TMP=$(mktemp -d)
fails=0
pass=0

export HOME="$TMP/home"
mkdir -p "$HOME"
export VAULT_DIR="$TMP/vault"
export VAULT_STATE_DIR="$TMP/state"
unset CLAUDE_PLUGIN_ROOT

# shellcheck source-path=SCRIPTDIR
# shellcheck source=../../plugin/scripts/lib.sh
. "$REPO/plugin/scripts/lib.sh"

cleanup() {
  rm -rf "$TMP"
}
trap cleanup EXIT

# fail <message>
# Counts one mismatch. The suite keeps going so the rest still run.
fail() {
  printf 'FAIL %s\n' "$*" >&2
  fails=$((fails + 1))
}

# check <got> <want> <label>
# One expected string, including the empty string.
check() {
  local got="$1" want="$2" label="$3"
  if [ "$got" = "$want" ]; then
    pass=$((pass + 1))
  else
    fail "$label got [$got] want [$want]"
  fi
}

# commit_repo <dir>
# One local commit so worktrees and submodules have a HEAD.
commit_repo() {
  local dir="$1"
  GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.com \
    GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.com \
    git -C "$dir" -c commit.gpgsign=false commit -q -m t
}

# expect_mono <root> <yes|no>
# is_monorepo against a fixture or a temp checkout.
expect_mono() {
  local root="$1" want="$2"
  if [ "$want" = "yes" ]; then
    if is_monorepo "$root"; then
      pass=$((pass + 1))
    else
      fail "expected monorepo: $root"
    fi
  elif is_monorepo "$root"; then
    fail "expected a single repo: $root"
  else
    pass=$((pass + 1))
  fi
}

while IFS= read -r line || [ -n "$line" ]; do
  case "$line" in
    ""|\#*) continue ;;
  esac
  case "$line" in
    *$'\t'*) ;;
    *) fail "repo-keys row has no tab: $line"; continue ;;
  esac
  url=${line%%$'\t'*}
  key=${line#*$'\t'}
  check "$(repo_name_from_remote "$url")" "$key" "remote [$url]"
done <"$FIX/repo-keys.tsv"

while IFS= read -r line || [ -n "$line" ]; do
  case "$line" in
    ""|\#*) continue ;;
  esac
  case "$line" in
    *$'\t'*) ;;
    *) fail "scopes row has no tab: $line"; continue ;;
  esac
  tree=${line%%$'\t'*}
  rest=${line#*$'\t'}
  rel=${rest%%$'\t'*}
  case "$rest" in
    *$'\t'*) scope=${rest#*$'\t'} ;;
    *) scope="" ;;
  esac
  case "$rel" in
    */) kind="dir" ;;
    *) kind="file" ;;
  esac
  got=$(scope_in_root "$FIX/$tree" "$rel" "$kind")
  check "$got" "$scope" "$tree $rel"
done <"$FIX/scopes.tsv"

expect_mono "$FIX/tree" yes
expect_mono "$FIX/tree-workspaces" yes
expect_mono "$FIX/tree-cargo" yes
expect_mono "$FIX/tree-single" no
expect_mono "$FIX/tree-empty-workspaces" no

check "$(scope_in_root "$FIX/tree" "apps/web" dir)" "apps/web" "directory apps/web"
check "$(scope_in_root "$FIX/tree" "apps/web" file)" "" "file path apps/web"

mkdir -p "$TMP/notgit"
check "$(repo_key_for "$TMP/notgit")" "_scratch" "outside git"
check "$(repo_root_for "$TMP/notgit")" "" "root outside git"

git init -q "$TMP/Example-Repo"
check "$(repo_key_for "$TMP/Example-Repo")" "example-repo" "uppercase checkout"

git init -q "$TMP/My Repo"
check "$(repo_key_for "$TMP/My Repo")" "_scratch" "unsafe checkout name"

git init -q --bare "$TMP/Shop.GIT"
check "$(repo_key_for "$TMP/Shop.GIT")" "shop" "bare repo"

git init -q "$TMP/seed"
printf '%s\n' "a" >"$TMP/seed/README.md"
git -C "$TMP/seed" add README.md
commit_repo "$TMP/seed"
git clone -q --bare "$TMP/seed" "$TMP/shop"
git -C "$TMP/shop" remote remove origin
git -C "$TMP/shop" worktree add -q "$TMP/shop-wt" HEAD
check "$(repo_key_for "$TMP/shop")" "shop" "bare repo without .git"
check "$(repo_key_for "$TMP/shop-wt")" "shop" "worktree of a bare repo without .git"

mono=$TMP/scoped
mkdir -p "$mono"
cp -R "$FIX/tree/." "$mono/"
git -C "$mono" init -q
git -C "$mono" add -A
commit_repo "$mono"
check "$(scope_for_file "$mono/apps/web/src/index.ts")" "apps/web" "absolute file"
check "$(scope_for_dir "$mono/apps/web")" "apps/web" "absolute directory"
check "$(scope_for_file "$mono/apps/web/src/missing.ts")" "apps/web" "deleted file"
check "$(scope_for_dir "$mono/apps/web/gone")" "apps/web" "deleted folder"

git init -q "$TMP/up"
git -C "$TMP/up" remote add upstream 'git@github.com:example-org/From-Up.git'
check "$(repo_key_for "$TMP/up")" "from-up" "upstream remote"

git init -q "$TMP/Fallback"
git -C "$TMP/Fallback" remote add origin 'https://github.com/example-org/My Repo.git'
check "$(repo_key_for "$TMP/Fallback")" "fallback" "invalid origin falls back"

git init -q "$TMP/mainrepo"
printf '%s\n' "a" >"$TMP/mainrepo/README.md"
git -C "$TMP/mainrepo" add README.md
commit_repo "$TMP/mainrepo"
git -C "$TMP/mainrepo" worktree add -q "$TMP/wt" HEAD
check "$(repo_key_for "$TMP/wt")" "mainrepo" "worktree without origin"
git -C "$TMP/wt" remote add origin 'git@github.com:example-org/example-repo.git'
check "$(repo_key_for "$TMP/wt")" "example-repo" "worktree origin"
check "$(cd "$(repo_root_for "$TMP/wt")" && pwd -P)" "$(git -C "$TMP/wt" rev-parse --show-toplevel)" "worktree root"
mkdir -p "$TMP/wt/apps/web"
case "$TMP/wt/apps/web" in
  "$(repo_root_for "$TMP/wt/apps/web")"/*) pass=$((pass + 1)) ;;
  *) fail "repo root is not a prefix of the path it was given" ;;
esac

git init -q "$TMP/super"
printf '%s\n' "s" >"$TMP/super/README.md"
git -C "$TMP/super" add README.md
commit_repo "$TMP/super"
git init -q "$TMP/libshop"
printf '%s\n' "l" >"$TMP/libshop/README.md"
git -C "$TMP/libshop" add README.md
commit_repo "$TMP/libshop"
if git -C "$TMP/super" -c protocol.file.allow=always submodule add -q "$TMP/libshop" libs/libshop; then
  check "$(repo_key_for "$TMP/super/libs/libshop")" "libshop" "submodule checkout"
else
  fail "could not add a local submodule"
fi

mkdir -p "$TMP/cargo-ws/crates/util"
printf '%s\n' '[package]' '[workspace]   ' >"$TMP/cargo-ws/Cargo.toml"
printf '%s\n' 'name = "util"' >"$TMP/cargo-ws/crates/util/Cargo.toml"
expect_mono "$TMP/cargo-ws" yes
check "$(scope_in_root "$TMP/cargo-ws" "crates/util/src/lib.rs" file)" "crates/util" "cargo trailing space"

mkdir -p "$TMP/cargo-no/crates/util"
printf '%s\n' ' [workspace]' >"$TMP/cargo-no/Cargo.toml"
printf '%s\n' 'name = "util"' >"$TMP/cargo-no/crates/util/Cargo.toml"
expect_mono "$TMP/cargo-no" no

mkdir -p "$TMP/pkg-obj/apps/web"
printf '%s\n' '{"workspaces":{"packages":["apps/*"]}}' >"$TMP/pkg-obj/package.json"
printf '%s\n' '{"name":"web"}' >"$TMP/pkg-obj/apps/web/package.json"
expect_mono "$TMP/pkg-obj" yes
check "$(scope_of_dir "$TMP/pkg-obj" "apps/web")" "apps/web" "workspaces.packages"

if (
  empty=$TMP/missing-plugin
  mkdir -p "$empty"
  # shellcheck disable=SC2030
  export CLAUDE_PLUGIN_ROOT="$empty"
  # shellcheck disable=SC2030
  export VAULT_DIR="$TMP/vault-missing"
  # shellcheck disable=SC2030
  export VAULT_STATE_DIR="$TMP/state-missing"
  # shellcheck source-path=SCRIPTDIR
  # shellcheck source=../../plugin/scripts/lib.sh
  . "$REPO/plugin/scripts/lib.sh"
  scope_of_file "$FIX/tree" "apps/web/src/index.ts" >"$TMP/missing-one"
  scope_of_dir "$FIX/tree" "apps/web" >"$TMP/missing-two"
  one=$(cat "$TMP/missing-one")
  two=$(cat "$TMP/missing-two")
  count=$(grep -c "ERROR shared list missing" "$VAULT_STATE_DIR/vault.log" || true)
  if [ -z "$one" ] && [ -z "$two" ] && [ "${count:-0}" -eq 1 ]; then
    exit 0
  fi
  printf 'missing lists scope [%s]/[%s] log count [%s]\n' "$one" "$two" "${count:-0}" >&2
  exit 1
); then
  pass=$((pass + 1))
else
  fail "missing lists"
fi

if (
  blank=$TMP/blank-plugin
  mkdir -p "$blank/shared" "$TMP/blank-repo/apps/web"
  printf '%s\n' '# none' >"$blank/shared/workspace-markers.txt"
  printf '%s\n' '# none' >"$blank/shared/project-manifests.txt"
  printf '%s\n' '{"workspaces":["apps/*"]}' >"$TMP/blank-repo/package.json"
  printf '%s\n' '{"name":"web"}' >"$TMP/blank-repo/apps/web/package.json"
  # shellcheck disable=SC2031
  export CLAUDE_PLUGIN_ROOT="$blank"
  # shellcheck disable=SC2031
  export VAULT_DIR="$TMP/vault-blank"
  # shellcheck disable=SC2031
  export VAULT_STATE_DIR="$TMP/state-blank"
  # shellcheck source-path=SCRIPTDIR
  # shellcheck source=../../plugin/scripts/lib.sh
  . "$REPO/plugin/scripts/lib.sh"
  if is_monorepo "$TMP/blank-repo"; then
    printf 'comment-only lists still detected a monorepo\n' >&2
    exit 1
  fi
  if [ -f "$VAULT_STATE_DIR/vault.log" ] && grep -q "ERROR shared list missing" "$VAULT_STATE_DIR/vault.log"; then
    printf 'comment-only lists logged a missing file\n' >&2
    exit 1
  fi
  exit 0
); then
  pass=$((pass + 2))
else
  fail "comment-only lists"
fi

printf 'identity %s passed, %s failed\n' "$pass" "$fails"
if [ "$fails" -ne 0 ]; then
  exit 1
fi
