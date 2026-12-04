# Vault rules

This vault is one engineer's memory. It is plain Markdown files in a folder. An Obsidian-like notes app is optional.

## Layout

- `00-Inbox/` — raw capture. Has an index.
- `10-Daily/<date>.md` — one note per day, with a link to each session log from that day. No index.
- `20-Projects/<repo>/` — one folder per repository. The repo folder has an index.
  - `README.md` — goal, status, open questions.
  - `sessions/<date>-<sid>.md` — one log per Claude session. No index.
  - `decisions/` — decisions for this repo. Has an index.
  - `reviews/<repo>-pr-<n>.md` — one note per pull request the engineer reviewed.
  - `reviews/<repo>-pr-<n>-brief.md` — briefs for that pull request.
  - `review-lens.json` — lens data.
  - `review-lens.md` — the rendered lens. The `## My rules` section belongs to the engineer. Everything below it is rebuilt after each sync.
- `30-Decisions/` — decisions that apply across projects. Has an index.
- `40-Atoms/` — one concept per note. Notes named `review-*.md` are review rules. Has an index.
- `90-Archive/` — notes moved out of the way. Has an index.
- `MEMORY.md` — durable facts. A hook enforces the byte cap after each session distill.
- `CLAUDE.md` — this file.

`sessions/`, `reviews/`, and `10-Daily/` do not have an index. Link a pull request note as `[[<repo>-pr-<n>]]`.

## Who writes the review notes

`reviews/<repo>-pr-<n>.md` has one writer: the harvester. It rewrites the whole file on each sync. Do not edit it.

`reviews/<repo>-pr-<n>-brief.md` has one writer: the brief skill. Feedback the engineer gives during a session is appended under the latest `## Brief` section as `- [feedback] ...` lines.

`review-lens.json` is written only by the lens apply step. In `review-lens.md`, leave `## My rules` untouched and do not edit the sections below it; those are rebuilt.

Do not put a colleague's login in the vault. The engineer is `me`, the pull request author is `author`, and other people are `reviewer-1`, `reviewer-2`, in the order they first appear. Bots keep their logins.

## How to write

- Read a folder's `index.md` before changing that folder, when it has one.
- Wikilinks only: `[[note-name]]`. Not Markdown links.
- YAML frontmatter on every note, including a title.
- File names in kebab-case.
- One concept per permanent note.
- When you add a file in a folder that has an index, add one line under `## Contents`: `- [[note-name]] — <short hook>`. Do not rewrite the other lines.
- When you delete a file, remove its line.
- The lens is about code, not people. Do not write notes about a person's habits.
- Do not write secrets, tokens, or customer data into the vault.
- Do not post anything to GitHub.

## Memory

Search the vault before asking, when a past decision or a project's state might already be written down. Other sessions write here while you work, so read a note again when it has to be current. When the user tells you a durable fact about how they work, put it where the distiller will keep it.
