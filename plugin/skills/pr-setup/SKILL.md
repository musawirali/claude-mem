---
name: pr-setup
description: Turn on the PR reviewer. Checks gh and Node, then imports my past reviews of other people's pull requests (the last 90 days unless I give a number).
argument-hint: "[days of past reviews to import: default 90, 0 for none]"
disable-model-invocation: true
allowed-tools: 'Bash(env VAULT_DIR=* VAULT_GITHUB_ORG=* "${CLAUDE_PLUGIN_ROOT}/scripts/review-sync.sh" --days * --foreground) Bash(gh auth status) Bash(node --version) Bash(git --version) Bash(cp ~/.claude/settings.json ~/.claude/settings.json.vault-backup) Read Glob'
---

# Set up the PR reviewer

The reviewer is optional. Memory works without it. This turns it on: after this, a background sync at session start reads the reviews I post, at most every 6 hours.

The argument is `$ARGUMENTS`: how many days of my past reviews to import. Empty means 90. It must be a whole number, 0 or more; otherwise say so and stop. 0 imports nothing: the reviewer starts learning from the next review I post. A longer window gives the reviewer more of my habits from day one, and my rules don't fade with age, but it takes longer: about a minute for every 20 reviewed PRs.

Do these steps in order. Stop when a check fails and say what failed.

1. The vault must exist. Expand a leading `~` in `${user_config.vault_dir}` (empty means `~/.claude/vault`) and check that the folder has a `20-Projects` folder in it. If it doesn't, say to run `/vault:setup` first, and stop.

2. Check the tools. Run `gh auth status` (it must succeed; otherwise tell me to run `gh auth login`), `node --version` (22.19 or newer) and `git --version`.

3. Say that the reviewer keeps its own copy of each repo it reviews in `~/.claude/vault-state/code/`, so it can read the whole project and not only the diff. It never touches my own clones. The first review of a repo downloads it once (a big monorepo can take a few minutes and up to about a gigabyte); after that only changes are fetched. Each PR gets its own full copy of the files, at most 3 per repo are kept, copies for old PRs are removed after a week, and a repo not reviewed for 30 days is removed entirely. Ask: "Let Claude read the reviewer's code copies without asking each time?" If yes, run `cp ~/.claude/settings.json ~/.claude/settings.json.vault-backup` if the file exists, then add `Read(~/.claude/vault-state/code/**)` to `permissions.allow` in `~/.claude/settings.json`, keeping everything else as it is and skipping it if it's already there. If no, say Claude will ask the first time it reads one after a brief.

4. If `${user_config.github_org}` is empty, say the reviewer reads reviews from every org I can see, and that I can limit it to one by setting `github_org` in `/config`.

5. Run `env VAULT_DIR="${user_config.vault_dir}" VAULT_GITHUB_ORG="${user_config.github_org}" "${CLAUDE_PLUGIN_ROOT}/scripts/review-sync.sh" --days <days> --foreground` with the number of days in place of `<days>`. Run it in the background (the Bash tool's `run_in_background`), because a long window can take more than an hour. Tell me I can keep working and that you'll report when it finishes. With 0 it still runs: it marks today as the starting point, so the background sync only reads reviews from now on. A bare `VAULT_DIR=` prefix is not a known-safe assignment, so an allow rule cannot match the script behind it. `env` keeps the variables as arguments.

6. When it finishes, read the `vault-review-sync:` line. Say how many pull requests were scanned and how many changed, and that the review lens was updated for each repo that was applied. With 0, say no past reviews were imported and the reviewer learns from the next review I post. If the command fails, show the error.

7. Say what to run next: `/vault:pr-queue` for the PRs waiting on me, `/vault:pr-brief <pr>` to review one, and `/vault:pr-post` to post the review once I'm happy with it.
