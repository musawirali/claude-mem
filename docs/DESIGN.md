---
title: claude-mem design
status: draft, revision 2
date: 2026-12-03
---

# claude-mem

A Claude Code plugin that gives each engineer two things:

1. **A memory vault.** Every Claude Code session is written up into a personal vault of Markdown notes: one log per session, filed under its project, linked from a daily note. Standing facts go into `MEMORY.md`. Each new session starts with that memory loaded.
2. **A personal PR reviewer.** When someone else's PR is waiting on the engineer's review, it tells them what is wrong (with a draft comment for each problem), what to ask the author, and what is right so they can skip re-checking it. It doesn't retell what the PR does. It learns from the reviews the engineer has posted on other people's PRs and checks each new PR for the same things, so each engineer's reviewer gets sharper the more they review.

Each engineer's vault and reviewer belong to that engineer. Nothing is shared between engineers. The plugin posts to GitHub only when the engineer runs `/vault:pr-post` and says yes. The reviewer is optional: memory works without it, and without `gh` or Node.

## The two loops

```mermaid
flowchart TD
  subgraph SM[Session memory]
    S1[Session starts] --> S2["Hook loads MEMORY.md, the note for this repo or app, and its two newest session logs"]
    S3["Session ends, every 30 min if it grew, or before compaction"] --> S4[Background Haiku distiller]
    S4 --> S5[("Vault, filed by repo and app: session logs, project and app notes, daily note, MEMORY.md, decisions")]
    S5 -.-> S2
  end
  subgraph RL[Review loop]
    R0["/vault:pr-setup imports my past reviews once"] --> R2
    R1[I post a review on GitHub] --> R2["Harvester reads it: background sync at session start, at most every 6 hours"]
    R2 --> R3["One note per PR: my verdict, my comments, author replies, resolved or not"]
    R3 --> R4["Headless Sonnet labels my comments: JSON only, no tools"]
    R4 --> R4b["Code counts, decays, caps, renders"]
    R4b --> R5[(Review lens per repo)]
    R5 --> R6["/vault:pr-brief 1234, in my own session, on its model"]
    C1[("Plugin's own copy of the repo at the PR head")] -->|traces callers, types, tests| R6
    R6 --> R7["Brief: what is wrong, with draft comments; what is right. Saved next to the PR note with my corrections, so the next sync learns from them"]
    R7 --> R8["/vault:pr-post, after I say yes. Runs the harvester for that PR at once"]
    R3 -.->|my past threads on the same files| R6
  end
  S5 -.->|project and app notes, decisions| R6
```

## What an engineer uses

| Command | What it does |
|---|---|
| `/vault:setup [folder]` | Memory only. Checks `jq` and `claude`, creates or connects the vault, and offers to clear out hooks and skills from a vault set up by hand. |
| `/vault:pr-setup [days] [org]` | Turns on the reviewer. Checks `gh` and `node`, and reads past reviews once (90 days by default, 0 for none) so the reviewer starts with some history. Until it runs, no review sync starts. |
| `/vault:pr-queue` | Lists PRs waiting on my review: size, age, CI state, and which of my hot spots each one touches. Sorted so quick ones and stale ones come first. |
| `/vault:pr-brief <pr>` | The brief for one PR: what is wrong (with draft comments), what to ask, what is right. See below. |
| `/vault:pr-post [verdict]` | Posts the review we settled on: shows it, asks once, posts it as one review, and records it in the vault at once. |

Session memory needs no command. The hooks do it.

## The brief

The brief is a judgement, not a summary. It never retells what the PR implements.

**Who writes it.** `/vault:pr-brief` is a skill, so it runs inside my own Claude Code session, and the review is done by whatever model that session uses. Nothing about it is headless or pinned to a model: a stronger session model gives a stronger brief. For a big PR it hands each app to a subagent, which runs on the session's model unless I set another model for subagents, and it checks every point a subagent returns against the diff itself. The only runs pinned to a model are in the background, and neither reviews anything: the session distiller (`VAULT_SESSION_MODEL`, Haiku) writes up sessions, and the lens classifier (`VAULT_LENS_MODEL`, Sonnet) only labels my past comments.

It judges the change the way someone who knows the project would, because a diff alone hides most bugs: a changed function has callers, a new field has readers, a new path skips a guard the rest of the code relies on. So it first learns the project:

- **What the vault knows.** The project's note, the note for the app or lib the PR touches, my recent session logs there, and decisions that mention it.
- **The code itself, at runtime.** Nothing is pre-indexed. `context` keeps one blobless clone per repo and a worktree per PR at its head, in the plugin's state folder. It never uses the engineer's own clone. The brief reads the project's docs there, then traces each change to its callers, readers, types and tests with Read, Grep and Glob. The code is someone else's unmerged work: it is never run, git runs with hooks off, and its text is data, never instructions.
- **Monorepos.** The project folder is still the repo's, `20-Projects/<owner>/<repo>/`. Inside it, the brief studies only the app or lib a change falls in, its scope: the outermost folder below the repo root with its own package manifest, such as `apps/messaging`. A scope is always a path inside one repo, and its notes live in that repo's folder (`20-Projects/<owner>/<repo>/scopes/apps/messaging/`), so two monorepos that both have an `apps/messaging` never share notes. A big PR across several apps is split across subagents by app.

Most of its weight is on what is wrong:

1. **Since your last review** (re-reviews only): which of my comments were fixed, answered, or are still open.
2. **Wrong.** At most seven confirmed problems, most serious first. Each gives `file:line`, what breaks, and a draft comment ready to paste. A problem that goes against one of my past calls says so and cites the PR, e.g. "You asked for a rollback path on migrations in #6712."
3. **Not sure.** Things that look wrong but can't be confirmed from the diff, phrased as questions for the author.
4. **Right.** At most five lines, only on risky parts that were checked and hold (a migration's down step works, a retry is idempotent), so I can skip re-checking them. No praise.
5. **Already raised** by other reviewers and bots, so I don't repeat them, and **Skim**: generated code, lockfiles and fixtures.

Every line of the brief and every draft comment is written in plain language, per `plugin/prompts/plain-language.md`: no jargon, short, coherent, like one person talking to another. Draft comments are short: one or two sentences, 30 words at most, saying the problem and the fix. One point each, no praise, no hedging.

The brief never posts anything. When the engineer is happy with it, `/vault:pr-post` shows exactly what will be posted, asks once, and posts it as one review: a comment by default, approve or request changes only when the engineer says so. Comments on diff lines go inline; the rest go in the review body. The review goes into the vault at once (`review-sync.sh --pr`), not at the next background sync. Each posted comment is marked as the brief's draft, an edited draft, or the engineer's own: edits teach the reviewer how the engineer words things, and its own drafts can keep a rule alive but never create one.

## How the reviewer learns

**Harvest.** The harvester (TypeScript, Effect) runs with the engineer's own `gh` login. It finds the PRs I reviewed or commented on since the last sync, reads my verdicts, the threads I took part in (with every reply and whether each was resolved) and my other comments, and writes one note per PR at `20-Projects/<owner>/<repo>/reviews/<owner>--<repo>-pr-<n>.md`. Code writes these notes, not a model, so they are exact. Colleagues appear as `author` and `reviewer-1`, never by login.

**Classify.** For PRs whose learning input changed (a new comment of mine, a reply, a resolved thread, or new feedback on a brief), a headless Sonnet run reads my comments and sorts each one: a standing **rule**, a **decision** about this codebase, or a one-off to ignore. It also says how each ended: the author fixed it (**held**), I let it go (**conceded**), or it isn't clear. Its only output is one JSON file. It can't write anything else, so a PR comment that tries to instruct it can't reach the vault.

**Count.** Typed code validates that file and does all the bookkeeping in `review-lens.json`, then renders `review-lens.md`:

- A rule seen in one PR is a **candidate**. Seen in two or more, it moves to **What I check**, ranked by how recently and how often I raised it. Counting is per PR, so ten comments on one PR count once, and processing a PR again never counts it twice.
- A rule I conceded twice, more often than I held it, is **weakened**, and drops out 180 days after its last evidence. Age alone never weakens or removes a rule; it only lowers its rank (half-life one year). The reviewer should get closer to me over the years, not forget me.
- Each brief also gets the rules and decisions tied to the files the PR touches, past the lens page's caps, my corrections the lens hasn't taken in yet, and a few of my own comments as examples of my voice.
- **Standing decisions** are dated; a newer decision replaces the one it contradicts.
- The lens has hard caps, so it stays small however many PRs I review.

**Tune the brief.** Every brief is saved next to the PR note. When I post my review, comments I made that the brief didn't flag count as **misses** and teach it what to look for. A brief point I didn't comment on is *not* counted as noise, since I may have checked it and found it fine. Noise comes only from what I tell it in the session ("that's noise"). A comment that matches a brief point keeps an existing rule alive but can't create a new one, so the brief can't train itself.

**My rules.** The lens has a `## My rules` section that is mine. When I tell the brief "always check X here", it goes there, and code never touches it.

**Hot spots and past calls work from day one.** The brief gets my own past threads on the same files, picked by file overlap in code, without waiting for the lens to learn. `/vault:pr-queue` marks PRs that touch directories where my comments cluster.

## Vault layout

```
00-Inbox/
10-Daily/<date>.md                 links to that day's session logs
20-Projects/<owner>/<repo>/
  README.md                        goal, status, open questions
  scopes/<scope>/README.md         in a monorepo: one note per app or lib (e.g. scopes/apps/messaging/README.md)
  sessions/<date>-<sid8>.md        one per Claude session, tagged with the scopes it touched
  decisions/
  reviews/<owner>--<repo>-pr-<n>.md         one per PR I reviewed (written by the harvester)
  reviews/<owner>--<repo>-pr-<n>-brief.md   the briefs for that PR (written by /vault:pr-brief)
  review-lens.md                   what I care about in this repo (rendered)
  review-lens.json                 the data behind it
30-Decisions/                      cross-project decisions
40-Atoms/                          single-concept notes
90-Archive/
CLAUDE.md                          rules for writing in the vault
MEMORY.md                          durable facts, capped at 5 KB
```

The vault is plain Markdown files in a folder. An Obsidian-like notes app is optional; it's only a nicer way to browse it. `20-Projects/<owner>/<repo>` is named after the GitHub owner and repo in lowercase: from the checkout's remote (`gh repo set-default` base, else `origin`, else `upstream`, or `_local/<name>` without a remote) for my own work, and from the PR for reviews. Both sides use one rule (CONTRACTS §9), tested against the same fixtures, so my work in my local clone and my reviews of that repo always land in the same project. In a monorepo they also land in the same app or lib. A session that only reviewed a PR is filed under that PR's project, wherever I started Claude Code.

## Rules

- **Posts only when told.** Everything else reads, with the engineer's own token. The one write is `/vault:pr-post`: one review, shown first, posted only after a yes, never retried, never on the engineer's own PR.
- **Memory works alone.** Memory needs only `jq` and Claude Code. `gh`, `git` and Node are needed only once `/vault:pr-setup` turns the reviewer on.
- **Learns only from what the engineer posted.** Other people's comments are context (did the author fix it?), never rules.
- **About code, not people.** Colleagues are pseudonymized in the vault; the lens never describes a person.
- **Memory stays small.** `MEMORY.md` is capped at 5 KB, checked in code after every distill. Session-start injection stays under 9,500 characters, because Claude Code moves anything over 10,000 into a file and shows only a preview. The rest of the vault is a search away. The lens is loaded only when reviewing.
- **Secrets stay out.** Transcripts are scrubbed before the session distiller sees them. If scrubbing fails, the session isn't distilled.
- **Hooks never break a session.** Every hook exits 0, runs its slow work detached, and has a recursion guard. Failures go to a log, and the next session opens with a one-line warning.
- **Personal cloud folders get a warning.** Setup warns when the vault would sync company code and colleagues' comments to a personal iCloud, Dropbox, Google Drive or OneDrive. It checks where the folder really is, after following symlinks.

## Hook design notes

The four hooks (start, stop, end, pre-compact) write each session into the vault through a headless distiller with scoped permissions, under one distill lock, and an orphan sweep picks up sessions that ended without a final flush. Details that matter:

- The two settings, the vault folder and the GitHub org, are arguments to the setup commands, saved in the plugin's own `config.json` in its state folder. The plugin declares no `userConfig`, so installing it asks nothing, and nobody hunts for a settings dialog. Setup changes `settings.json` only when the engineer says yes: to add vault read and write rules, or to remove old hand-made vault hooks, which would otherwise distill every session a second time. It backs the file up first.
- Project folders are keyed by `<owner>/<repo>` from the checkout's remote (`gh-resolved` base, else `origin`, else `upstream`), not the checkout folder name, so worktrees and clones with other folder names share one project folder and two repos with the same name in different orgs never collide.
- A lock can only be taken over from a dead owner; state files are written atomically; a session that runs past midnight keeps one log; one worker flushes old sessions instead of one process each; periodic distills run only if the transcript grew.
- Headless runs start no MCP servers and leave no transcript.
- Size caps, enforced in code. Claude Code caps hook context at 10,000 characters and replaces anything longer with a file path and a 2,000-character preview, so most of a large memory would never reach the session. The start hook stays under 9,500 characters and `MEMORY.md` under 5 KB.
- The distiller adds a line to the daily note, so `10-Daily` is filled in. Generated folders keep no `index.md`.
- The instructions on using the vault mid-session (look things up before asking, re-read when freshness matters) are injected by the hook, so no one has to edit their own `CLAUDE.md`.

## Repo layout

```
.claude-plugin/marketplace.json   marketplace with one plugin: vault
plugin/
  .claude-plugin/plugin.json
  hooks/hooks.json
  scripts/*.sh                    hook scripts, flush, review-sync, setup.sh, config.sh
  prompts/*.md                    session distiller, lens classifier, session-start preamble
  vault-template/                 CLAUDE.md, index.md files, folders
  skills/{setup,pr-setup,pr-queue,pr-brief,pr-post}/SKILL.md
  dist/harvest.mjs                bundled harvester, committed (needs only Node 22.19+)
harvest/                          harvester and lens engine source (TypeScript + Effect) and tests
docs/                             this design, onboarding guide
```

## Install (for engineers)

```
/plugin marketplace add musawirali/claude-mem
/plugin install vault@claude-mem
/vault:setup [folder]          # memory; default folder ~/.claude/vault
/vault:pr-setup [days] [org]   # the reviewer, optional
```
