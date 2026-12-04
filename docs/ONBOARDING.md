---
title: Your own AI reviewer, and a memory for Claude Code
audience: engineers who review pull requests
date: 2026-12-03
---

# Your own AI reviewer, and a memory for Claude Code

There are more PRs to review than anyone can read closely. This plugin gives you two things to help with that:

1. **A reviewer that works for you.** When a teammate's PR is waiting on your review, it goes through the PR first. It tells you what's wrong, with a draft comment for each problem, and what's fine so you can skip checking it. It doesn't retell what the PR does. It learns from the reviews **you** have posted on other people's PRs and checks each new PR for the same things, so the more you review, the more it reviews like you.
2. **A memory for Claude Code.** Every session is written up into a vault of Markdown notes on your laptop: one log per session, filed by project, linked from a daily note. Each new session starts already knowing what you worked on and what you decided.

Both are yours. Your reviewer learns only from your reviews, your vault stays on your machine, and nothing is shared with anyone else. It posts to GitHub only when you run `/vault:pr-post` and say yes.

## Install

Memory needs `jq` and Claude Code. The reviewer also needs `gh` (logged in with `gh auth login`), `git` and Node 22.19 or newer. You can use memory alone and turn on the reviewer later.

In Claude Code:

```
/plugin marketplace add musawirali/claude-mem
/plugin install vault@claude-mem
```

Then restart Claude Code and run:

```
/vault:setup
```

Setup checks your tools and creates the vault in `~/.claude/vault`. To keep your notes somewhere else, give the folder: `/vault:setup ~/notes`. It can be a folder of Markdown notes you already have; setup only adds the files that are missing and never changes one that's there. Run it again with another folder to switch.

Setup tells you before it does anything you might not want:

- If the folder is in iCloud Drive, Dropbox, Google Drive or OneDrive, even through a symlink, it warns you that your notes would sync to that account, and asks before going on.
- It asks whether Claude may read and write the vault without asking each time. Say yes unless you want to approve every note and brief it saves.
- If you set up a vault by hand before, with your own `vault-*.sh` hooks in `~/.claude/settings.json`, it lists them and asks whether to remove them. Keep both and every session is written up twice. It backs up `settings.json` first.
- If you copied any of this plugin's commands into `~/.claude/skills` or `~/.claude/commands`, it lists them and asks whether to move them aside, so Claude doesn't pick an old copy.

That's all memory needs.

**Turn on the reviewer** if you review other people's PRs:

```
/vault:pr-setup
```

It checks `gh`, `git` and Node, then reads your past reviews of other people's PRs so your reviewer starts out knowing your habits. By default that's the last 90 days. Give a number to change it: `/vault:pr-setup 365` reads a year, and `/vault:pr-setup 0` reads nothing, so your reviewer learns only from the reviews you post from now on. The import runs in the background, about a minute for every 20 PRs, and you can keep working. Your reviewer reads reviews from every repository you can see; to stay inside one GitHub organization, name it: `/vault:pr-setup 90 acme`.

## Reviewing

**See what's waiting on you:**

```
/vault:pr-queue
```

You get one table: re-reviews first (the author is waiting on you, and usually only a little changed), then small PRs, then the rest by age. It marks PRs that touch code where you often leave comments.

**Get the brief for a PR.** Before it judges the change, the brief learns the project. It reads what your vault knows about it, then the code itself: it follows each change to the code that calls it, the types it uses and the tests around it, because most bugs hide outside the diff. In a monorepo, it studies the app or lib the PR touches, not the whole repo. To do that, it keeps its own copy of the repo at the PR's head, in `~/.claude/vault-state/code/`. It never touches your clone and never runs the PR's code. The first brief for a repo downloads it, which can take a few minutes for a big monorepo; later ones only fetch what changed.

```
/vault:pr-brief 1352
/vault:pr-brief acme/shop#1352
/vault:pr-brief https://github.com/acme/shop/pull/1352
```

The brief has:

- **Since your last review**: on a re-review, which of your comments were fixed, answered, or are still open.
- **Wrong**: real problems, most serious first, each with `file:line` and a draft comment you can paste. Then your own points: anything that breaks a rule you've applied in past reviews, with every place it happens and a link to the PR where you asked for it. Your points are never dropped to keep the brief short.
- **Not sure**: things that look off but can't be confirmed from the diff, written as questions for the author.
- **Right**: the risky parts it checked and found fine, so you don't have to.
- **Already raised**: what other reviewers and bots already said, so you don't repeat it.
- **Skim**: lockfiles, generated code and fixtures.

You read it, check what matters to you, and tell it what to change. The brief never posts.

**Post the review** when you're happy with it:

```
/vault:pr-post
/vault:pr-post request-changes
/vault:pr-post approve
```

It shows exactly what will be posted and asks once. Nothing goes to GitHub until you say yes. It posts one review: a comment unless you say `approve` or `request-changes`. Comments on lines in the diff go on those lines; the rest go in the review body. Your reviewer learns from it right away, including how you changed its drafts. You can also post on GitHub yourself; your reviewer reads those reviews too, at the next sync.

**Train it on your first briefs.** It won't review like you on day one. Read its first briefs closely and tell it where it's off. It remembers each correction from the very next brief:

- "You missed X." It looks for that on every PR from now on.
- "That's noise." It stops raising that kind of thing.
- "Say it like this", "make that a Wrong, not a question", or a draft comment you rewrite. It words and files that kind of point your way from now on.
- "Always check Y in this repo." That becomes one of your own rules, and the reviewer never changes or drops it.

Draft comments are short, one or two sentences with the problem and the fix, and written to sound like the comments you post. The brief and every comment are in plain language: no jargon, short sentences, like one person talking to another.

## How your reviewer learns

A review you post with `/vault:pr-post` is read the moment it's posted. One you post on GitHub yourself is read the next time you start Claude Code (at most every 6 hours) or ask for a brief. It sorts your comments into rules you apply ("migrations need a down step"), decisions about the codebase ("no new v1 endpoints"), and one-offs it ignores. It also notes how each one ended: whether the author fixed it, or you let it go. Every brief after that checks the PR against these rules and decisions, and links the PR where you raised each one.

Your rules for each repo are in `20-Projects/<owner>/<repo>/review-lens.md` in your vault:

- A rule you've raised in two or more PRs goes under **What I check**. One you've raised once waits under **Candidates**.
- A rule you keep letting go (the author pushes back and you concede) fades out. Rules don't fade just because time passed: a habit you had two years ago still counts. Older evidence only ranks a little lower.
- **My rules** at the top is yours to edit. Everything below it is rebuilt from your reviews.

Comments you post after taking the brief's suggestion keep your existing rules alive, but they can't create new ones. Your reviewer learns from you, not from itself. When you rewrite one of its drafts before posting, it learns how you like that kind of point worded.

The lens page shows your top rules. Every brief also gets every rule you've ever applied to the files that PR touches, so nothing you care about is left out for space.

## Your vault

```
10-Daily/                      a note per day, linking that day's sessions
20-Projects/<owner>/<repo>/
  README.md                    what the project is, where it stands
  scopes/apps/web/README.md    in a monorepo: a note per app or lib you work on
  sessions/                    one log per Claude Code session
  reviews/                     one note per PR you reviewed, plus its briefs
  review-lens.md               what you look for in this repo
30-Decisions/                  decisions that span projects
40-Atoms/                      small notes on one idea each
MEMORY.md                      the standing facts every session starts with
```

Your own work and your reviews of the same repo share one project folder, named `<owner>/<repo>` after the GitHub owner and repo (or `_local/<name>` without a remote). In a monorepo, both also share the note for each app or lib. When you start Claude Code inside an app's folder, that app's note is what the session starts with.

It's plain Markdown files in a folder. Any editor works. If you want to browse it and follow the `[[links]]` between notes, open the folder in an Obsidian-like notes app; you don't need one.

Sessions are written up in the background when they end (and every 30 minutes in a long session) by a small, cheap model. You don't need to do anything. If you tell Claude a lasting fact ("I'm on the payments team", "I like small PRs"), it goes into `MEMORY.md`.

## Privacy

- Colleagues are never named in your vault. PR notes call them `author` and `reviewer-1`.
- Session transcripts are scrubbed for tokens, keys and passwords before they're written up. If scrubbing fails, that session is skipped.
- Keep your vault on your laptop. Setup warns you if you point it at iCloud, Dropbox or Google Drive, because company code and colleagues' comments would sync to a personal account.

## If something's off

- A new session starts with a one-line warning if anything failed in the last day. The details are in `~/.claude/vault-state/vault.log`.
- `gh` errors: run `gh auth status`, and `gh auth login` if needed.
- A reviewer command says the reviewer isn't set up: run `/vault:pr-setup`.
- To stop the plugin: `/plugin disable vault@claude-mem`. Your vault stays where it is.

Questions and ideas: open an issue on `musawirali/claude-mem`.
