---
name: setup
description: Create or connect the memory vault, and clear out an older hand-made vault setup. Memory only; the PR reviewer is set up separately with /vault:pr-setup.
argument-hint: "[vault folder: default the saved one, else ~/.claude/vault]"
disable-model-invocation: true
allowed-tools: 'Bash(jq --version) Bash(claude --version) Bash("${CLAUDE_PLUGIN_ROOT}/scripts/setup.sh" *)'
---

# Set up the vault

This sets up memory only: each session is written into a folder of Markdown notes. It needs `jq` and Claude Code, nothing else. The PR reviewer is optional and has its own setup, `/vault:pr-setup`.

The argument is `$ARGUMENTS`: the vault folder. It may be a folder of notes I already have; nothing in it is overwritten. Empty means the folder saved by an earlier setup, or `~/.claude/vault` when none was saved. Setup is safe to run again, and running it with another folder switches the vault to that folder. Notes in the old folder are not moved.

Every step below runs `"${CLAUDE_PLUGIN_ROOT}/scripts/setup.sh"`, which prints one JSON object. Pass a folder as one quoted argument. On exit 2, show its error and stop. On any other failure, show the stderr and stop.

Do these steps in order.

1. Check the tools. Run `jq --version` and `claude --version`. If either fails, say which one is missing and stop.

2. Run `"${CLAUDE_PLUGIN_ROOT}/scripts/setup.sh" check "<folder>"`, or `"${CLAUDE_PLUGIN_ROOT}/scripts/setup.sh" check` when `$ARGUMENTS` is empty. Tell me, in a few lines:
   - the folder (`vault_dir`), and where it really is (`physical_dir`) when that differs;
   - whether it exists, and which starter files setup will add (`missing`, or "none"). Files already there are never changed.

3. If `cloud` is not null, warn: "<vault_dir> is in <cloud>. Session notes can quote company code and conversations, and they would sync to that account." Ask whether to use it anyway. If not, stop and say to run `/vault:setup <another folder>`.

4. Run `"${CLAUDE_PLUGIN_ROOT}/scripts/setup.sh" vault "<vault_dir>"` with the `vault_dir` from step 2. It creates the folder, adds the missing starter files, and saves the folder for the hooks and the other commands. Say which files it added (`added`).

5. Ask: "Let Claude read and write your vault without asking each time?" If yes, run `"${CLAUDE_PLUGIN_ROOT}/scripts/setup.sh" allow vault` and say which rules it added and where it backed up `settings.json`. If no, say Claude will ask before each write to the vault.

6. If `old_hooks` is not empty, these hooks come from a vault set up by hand before this plugin. List each one's event and command, then warn plainly: "If you keep them, both run: every session is distilled twice, by two headless Claude runs, and its notes are written twice, maybe into two vaults." Ask: "Remove the old hooks? This plugin's hooks do the same job." If yes, run `"${CLAUDE_PLUGIN_ROOT}/scripts/setup.sh" old-hooks remove`. Say what it removed, where the backup is, that the scripts those hooks called are no longer used and can be deleted, and that sessions already open may still run the old hooks until they restart. If no, repeat the warning in one line.

7. If `old_skills` is not empty, these are personal copies of this plugin's commands. List them, and explain in one line: this plugin's commands are `/vault:<name>`, so an old copy still loads beside it as `/<name>`, and Claude may pick the old one when it chooses a skill by itself. Ask: "Move the old copies out of your skills folder?" If yes, run `"${CLAUDE_PLUGIN_ROOT}/scripts/setup.sh" old-skills move` and say where they went: they can be moved back by hand. If no, say both stay.

8. Report: the vault folder, and that sessions are written into it from now on. Then say, in one line, that if they review other people's PRs they can run `/vault:pr-setup` to turn on the reviewer, which needs `gh`, `git` and Node 22.19 or newer.
