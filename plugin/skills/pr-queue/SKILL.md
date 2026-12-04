---
name: pr-queue
description: Show the pull requests waiting on my review, sorted so I can clear them fast. Re-reviews first, then small PRs, then the rest by age. Each row shows size, CI, age and which of my hot spots it touches. Never posts to GitHub.
when_to_use: >-
  "what's in my review queue", "what PRs do I need to review", "what should I review next", start of a review session.
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/dist/harvest.mjs" queue *)
---

# PR queue

Run:

```
node "${CLAUDE_PLUGIN_ROOT}/dist/harvest.mjs" queue --vault "${user_config.vault_dir}" --org "${user_config.github_org}"
```

It prints JSON: `prs`, each with repo, number, title, author, ages, whether I was asked directly or through a team, size, CI state, changed lines per kind of file, whether I reviewed it before (`reReview`), and my hot spots it touches. On exit 3, tell me to run `gh auth login`. If `node` isn't found (exit 127), the reviewer isn't set up: tell me to run `/vault:pr-setup`. On any other failure, show the stderr and stop.

If the list is empty, say "Nothing is waiting on your review." and stop.

## Order

1. **Re-reviews**: `reReview` is set. The author is waiting on me and the change since my last look is usually small. Fewest `commitsSince` first.
2. **Quick ones**: under 150 changed lines in `code`, `migration` and `config` together. Oldest first.
3. **The rest**, oldest first by `createdAt`.

Within each group, put PRs that ask me directly before ones that ask my team.

## Show

One table, then one line:

```
| # | PR | What | Author | Size | Age | CI | Notes |
|---|----|------|--------|------|-----|----|-------|
| 1 | shop#1352 | <title, cut to 60 characters> | <author> | +40 −12 (code 30) | 2d | pass | re-review, 2 commits since you asked for changes |
| 2 | billing-api#6801 | … | … | +410 −90 (migration 60) | 5d | fail | hot spot: src/invoices/sync |
```

- **Size**: total `+additions −deletions`, then the largest non-skim kinds in parentheses. Leave out `generated` and `lockfile` from the parentheses.
- **Age**: since `createdAt`, as `3h`, `2d` or `3w`.
- **CI**: `pass`, `fail`, `running` or `none`.
- **Notes**: `re-review` with my last verdict and commits since; `team` if asked through a team; each hot spot's directory; `migration` if any migration file changed.

Then: `Start with /vault:pr-brief <first PR>.` If more than 15 PRs are waiting, show the first 15 and say how many more there are.

Don't read any diffs here. The queue is meant to be fast.
