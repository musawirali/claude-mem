# Old personal skills and commands. Sourced by setup.sh.

# shellcheck shell=bash

if [ "${_vault_lib_loaded:-0}" != 1 ]; then
  # shellcheck source-path=SCRIPTDIR
  # shellcheck source=lib.sh
  . "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
fi

# list_old_skills
# Personal skill dirs and command files that mention vault or harvest.mjs.
# One path per line, plugin skill names in C order, the skill dir before the command.
list_old_skills() {
  local name skill_md cmd names home
  home=${HOME%/}
  [ -n "$home" ] || home=/
  [ -d "$SKILLS_DIR" ] || return 0
  names=$(find "$SKILLS_DIR" -mindepth 1 -maxdepth 1 -type d -exec basename {} \; | LC_ALL=C sort)
  while IFS= read -r name; do
    [ -n "$name" ] || continue
    skill_md="$home/.claude/skills/$name/SKILL.md"
    if [ -f "$skill_md" ] && grep -i -q -F -e 'vault' -e 'harvest.mjs' "$skill_md"; then
      printf '%s\n' "$home/.claude/skills/$name"
    fi
    cmd="$home/.claude/commands/$name.md"
    if [ -f "$cmd" ] && grep -i -q -F -e 'vault' -e 'harvest.mjs' "$cmd"; then
      printf '%s\n' "$cmd"
    fi
  done <<EOF
$names
EOF
}

# old_skills_root
# Prints a new stamp directory under $VAULT_STATE_DIR/old-skills.
old_skills_root() {
  local stamp root
  stamp=$(date '+%Y%m%d-%H%M%S')
  root="$VAULT_STATE_DIR/old-skills/$stamp"
  if [ -e "$root" ]; then
    root="$VAULT_STATE_DIR/old-skills/${stamp}-$$"
  fi
  printf '%s\n' "$root"
}

# move_old_skill <root> <from>
# Moves one skill directory or command file under root. Appends from and to.
move_old_skill() {
  local root="$1" from="$2" to base
  base=$(basename "$from")
  case "$from" in
    */.claude/commands/*.md) to="$root/commands/$base" ;;
    *) to="$root/skills/$base" ;;
  esac
  mkdir -p "$(dirname "$to")" || fail 5 "could not create $(dirname "$to")"
  if [ -e "$to" ] || [ -L "$to" ]; then
    fail 5 "refusing to overwrite $to"
  fi
  mv "$from" "$to" || fail 5 "could not move $from"
  printf '%s\t%s\n' "$from" "$to" >>"$WORK/moved.tsv"
}
