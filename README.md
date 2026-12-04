# claude-mem

A Claude Code plugin that gives each engineer two things:

1. **A personal reviewer for other people's PRs.** When a PR is waiting on your review, `/vault:pr-brief` goes through it first and tells you what's wrong, with a short draft comment for each problem, and what's fine so you can skip it. It learns from the reviews you've posted before and checks each new PR for the same things. When you're happy with the review, `/vault:pr-post` posts it after you say yes, and your reviewer learns from it at once.
2. **A memory for Claude Code.** Sessions are written up into a folder of Markdown notes on your laptop, filed by project, so each new session starts knowing what you worked on and decided.

Engineers: read [docs/ONBOARDING.md](docs/ONBOARDING.md). Install:

```
/plugin marketplace add musawirali/claude-mem
/plugin install vault@claude-mem
/vault:setup [folder]          # memory; default folder ~/.claude/vault
/vault:pr-setup [days] [org]   # the reviewer, optional
```

Memory needs `jq` and Claude Code. The reviewer also needs `gh` (logged in), `git` and Node 22.19 or newer. You can use memory alone.

## Commands

| Command | What it does |
|---|---|
| `/vault:setup [folder]` | Checks `jq` and Claude Code, then creates the vault, or connects a folder of notes you already have. Offers to remove hooks and skills left from a vault set up by hand. Memory only |
| `/vault:pr-setup [days] [org]` | Turns on the reviewer: checks `gh`, `git` and Node, imports your past reviews (90 days by default, `0` for none), and can limit it to one GitHub org |
| `/vault:pr-queue` | PRs waiting on you, re-reviews and small ones first |
| `/vault:pr-brief <pr>` | What's wrong and what's right in one PR, with draft comments |
| `/vault:pr-post [comment\|approve\|request-changes]` | Posts the review you settled on, after you say yes, and records it in memory at once |

## How it fits together

- **Hooks** (`plugin/hooks/hooks.json`, `plugin/scripts/`) write each session into the vault. Once the reviewer is set up, they also start a review sync at most every 6 hours.
- **The harvester** (`plugin/dist/harvest.mjs`, source in `harvest/`) reads your posted reviews with `gh` and writes one note per PR with colleagues' names replaced and secrets scrubbed. Its only write to GitHub is `post`, which `/vault:pr-post` runs once you say yes.
- **The review lens** (`20-Projects/<owner>/<repo>/review-lens.md`) is built from those notes. A small model only labels each of your comments; code does the counting, ageing and ranking, so the lens can't drift on its own. `## My rules` at the top is yours to edit.
- **The brief** studies the project before it judges the change. It reads your vault's notes about the project, then the code itself in a copy of the repo at the PR's head, kept in `~/.claude/vault-state/code/` (never your own clone). It traces callers, types and tests, and applies the lens and your past comments on the same files. In a monorepo, the project is the app or lib the PR touches.

Design: [docs/DESIGN.md](docs/DESIGN.md). Interfaces between the pieces: [docs/CONTRACTS.md](docs/CONTRACTS.md).

## Layout

```
.claude-plugin/marketplace.json   marketplace with one plugin: vault
plugin/
  .claude-plugin/plugin.json      manifest
  hooks/hooks.json
  scripts/*.sh                    hook scripts, flush, review sync, setup and settings
  prompts/*.md                    session distiller, lens classifier, session-start preamble, plain-language rules
  shared/secret-patterns.txt      secret scrubber patterns, shared by the scripts and the harvester
  vault-template/                 starting vault
  skills/                         setup, pr-setup, pr-queue, pr-brief, pr-post
  dist/harvest.mjs                bundled harvester, committed
harvest/                          harvester and lens engine (TypeScript, Effect), with tests
test/hooks/run.sh                 hook tests
test/setup/run.sh                 setup and settings tests
docs/                             design, contracts, onboarding
```

## Developing

```bash
cd harvest && bun install && bun test && bun run typecheck && bun run build   # rebuilds plugin/dist/harvest.mjs
test/hooks/run.sh                                                             # hook tests
test/setup/run.sh                                                             # setup and settings tests
shellcheck -x plugin/scripts/*.sh
claude plugin validate ./plugin
```

Try a local copy without installing it: `claude --plugin-dir ./plugin`.

Commit `plugin/dist/harvest.mjs` whenever `harvest/` changes. Engineers run the bundle as it is, with no install step.

## License

MIT. See [LICENSE](LICENSE). The bundled harvester includes Effect, also MIT: [plugin/dist/THIRD_PARTY_NOTICES.txt](plugin/dist/THIRD_PARTY_NOTICES.txt).
