---
name: pr-setup
description: Turn on the PR reviewer. Checks gh and Node, then imports my past reviews of other people's pull requests (the last 90 days unless I give a number). Can limit the reviewer to one GitHub org.
argument-hint: "[days of past reviews to import: default 90, 0 for none] [GitHub org: default every org, * for every org]"
disable-model-invocation: true
allowed-tools: 'Bash("${CLAUDE_PLUGIN_ROOT}/scripts/config.sh") Bash("${CLAUDE_PLUGIN_ROOT}/scripts/config.sh" set github_org *) Bash("${CLAUDE_PLUGIN_ROOT}/scripts/setup.sh" allow code) Bash("${CLAUDE_PLUGIN_ROOT}/scripts/review-sync.sh" --days * --foreground) Bash(gh auth status) Bash(node --version) Bash(git --version) Read Glob'
---

# Set up the PR reviewer

The reviewer is optional. Memory works without it. This turns it on: after this, a background sync at session start reads the reviews I post, at most every 6 hours.

The argument is `$ARGUMENTS`: up to two words, in either order.

- A whole number is how many days of my past reviews to import. None means 90. 0 imports nothing: the reviewer starts learning from the next review I post. A longer window gives the reviewer more of my habits from day one, and my rules don't fade with age, but it takes longer: about a minute for every 20 reviewed PRs.
- Any other word is the GitHub org to limit the reviewer to, and `*` means every org. None keeps the org saved earlier, which is every org until one is saved.

Two numbers, two other words, or more than two words: say what's wrong and stop.

Do these steps in order. Stop when a check fails and say what failed.

1. The vault must exist. Run `"${CLAUDE_PLUGIN_ROOT}/scripts/config.sh"`. It prints the settings in effect as JSON. Check that its `vault_dir` has a `20-Projects` folder in it. If it doesn't, say to run `/vault:setup` first, and stop.

2. Check the tools. Run `gh auth status` (it must succeed; otherwise tell me to run `gh auth login`), `node --version` (22.19 or newer) and `git --version`.

3. Say that the reviewer keeps its own copy of each repo it reviews in `~/.claude/vault-state/code/`, so it can read the whole project and not only the diff. It never touches my own clones. The first review of a repo downloads it once (a big monorepo can take a few minutes and up to about a gigabyte); after that only changes are fetched. Each PR gets its own full copy of the files, at most 3 per repo are kept, copies for old PRs are removed after a week, and a repo not reviewed for 30 days is removed entirely. Ask: "Let Claude read the reviewer's code copies without asking each time?" If yes, run `"${CLAUDE_PLUGIN_ROOT}/scripts/setup.sh" allow code` and say which rule it added and where it backed up `settings.json`. If no, say Claude will ask the first time it reads one after a brief.

4. If an org was given, run `"${CLAUDE_PLUGIN_ROOT}/scripts/config.sh" set github_org "<org>"` (`"*"` for every org). On exit 2, say it isn't a GitHub org name and stop. Then say which org the reviewer reads, from the `github_org` printed last: the org's name, or every org I can see when it is empty. Say once that running `/vault:pr-setup <days> <org>` again changes it.

5. Run `"${CLAUDE_PLUGIN_ROOT}/scripts/review-sync.sh" --days <days> --foreground` with the number of days in place of `<days>`. Run it in the background (the Bash tool's `run_in_background`), because a long window can take more than an hour. Tell me I can keep working and that you'll report when it finishes. With 0 it still runs: it marks now as the starting point, so the background sync only reads reviews from now on.

6. When it finishes, read the `vault-review-sync:` line. Say how many pull requests were scanned and how many changed, and that the review lens was updated for each repo that was applied. With 0, say no past reviews were imported and the reviewer learns from the next review I post. If the command fails, show the error.

7. Say what to run next: `/vault:pr-queue` for the PRs waiting on me, `/vault:pr-brief <pr>` to review one, and `/vault:pr-post` to post the review once I'm happy with it.
