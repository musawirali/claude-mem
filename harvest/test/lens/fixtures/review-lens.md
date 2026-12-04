---
title: Review lens — example-org/example-repo
type: review-lens
project: example-org/example-repo
updated: 2026-12-03
prs_reviewed: 2
---

# Review lens — example-org/example-repo

What I look for when I review example-org/example-repo, learned from the reviews I post. Everything below "My rules" is rebuilt after each sync; write your own rules under "My rules".

## My rules
- Check the lock order.  
### Nested
keep this trailing space 

## What I check
1. Check the transaction boundary. Seen 5, last 2026-12-01. [[example-org--example-repo-pr-20]] [[example-org--example-repo-pr-18]] [[example-org--example-repo-pr-17]]
2. Name the lock order. Seen 2, last 2026-10-01. [[example-org--example-repo-pr-9]] [[example-org--example-repo-pr-8]]
3. Flag a missing index. Seen 2, last 2026-09-03. [[example-org--example-repo-pr-1]] [[example-org--example-repo-pr-2]]

## Candidates
- Ask why this cache exists. Last 2026-11-01. [[example-org--example-repo-pr-7]]

## Standing decisions
- 2026-12-01: Use Effect for this boundary. [[example-org--example-repo-pr-20]]
- 2026-11-01: Keep the lock order. [[example-org--example-repo-pr-7]]

## Brief tuning
- Look for: Missing index. (2×)
- Skip: Generated file. (1×)
- Style: Name the invariant. (1×)

## Weakened
- Require a migration rollback. conceded in [[example-org--example-repo-pr-6]] [[example-org--example-repo-pr-5]]
