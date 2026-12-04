---
name: setup
description: Create the memory vault and check the tools it needs. Memory only; the PR reviewer is set up separately with /vault:pr-setup.
disable-model-invocation: true
allowed-tools: 'Bash(jq --version) Bash(claude --version) Bash(cp ~/.claude/settings.json ~/.claude/settings.json.vault-backup) Read Glob'
---

# Set up the vault

This sets up memory only: sessions written into a folder of Markdown notes. It needs `jq` and Claude Code, nothing else. The PR reviewer is optional and has its own setup, `/vault:pr-setup`.

Do these steps in order. Stop when a check fails and say what failed.

1. Check the tools. Run `jq --version` and `claude --version`.

2. The vault folder is `${user_config.vault_dir}`. If that is empty, use `~/.claude/vault`. Ask which folder to use, and offer an existing folder of Markdown notes. Expand a leading `~`. Do not change the vault path in `~/.claude/settings.json`. If they want a different folder, tell them to set `vault_dir` in `/config` and run `/vault:setup` again. Hook processes do not see the path you type here; they read the plugin option.

3. If `${user_config.vault_dir}` is inside `~/Library/Mobile Documents`, Dropbox, Google Drive, or OneDrive, warn them that company code and session notes would sync to a personal account. Continue only if they still want that folder.

4. Copy `${CLAUDE_PLUGIN_ROOT}/vault-template` into `${user_config.vault_dir}`. Create missing folders. If a file is already there, leave it as it is.

5. Ask: "Let Claude read and write your vault without asking each time?" If they say yes:
   - Write the vault path as `~/<rest>` when it is inside the home folder, otherwise as `//<absolute path>` (two slashes mark an absolute path in a permission rule).
   - Run `cp ~/.claude/settings.json ~/.claude/settings.json.vault-backup` if the file exists.
   - Add `Read(<path>/**)` and `Edit(<path>/**)` to `permissions.allow` in `~/.claude/settings.json`, keeping everything else in the file as it is, and skipping a rule that is already there. Create the file with just these rules if it doesn't exist.
   - If they say no, tell them Claude will ask before each write to the vault.

6. Read `~/.claude/settings.json`. If any hook command contains `vault-`, warn that those old hooks and this plugin would both run. Recommend removing the old ones. Do not remove them.

7. Report: the vault folder, and that each session from now on is written into it. Then say, in one line, that if they review other people's PRs they can run `/vault:pr-setup` to turn on the reviewer, which needs `gh`, `git` and Node 22.19 or newer.
