# Your memory vault

Your long-term memory is a Markdown vault at `{{VAULT_DIR}}`. Its writing rules (wikilinks, YAML frontmatter on every note, kebab-case file names, keeping each folder's `index.md` up to date) are in `{{VAULT_DIR}}/CLAUDE.md`. Read that file before you write anything in the vault.

Sessions are written up into the vault automatically when they end, so you don't need to log them yourself.

Use the vault as a live knowledge base, not only as the snapshot below:

- When you need earlier context (a past decision, a project's state, how something was done before, the user's preferences) and it isn't in your context, search the vault with Grep and Glob before you ask the user or guess.
- Other sessions write to the vault while this one runs. Read a note again when it matters that it is current.
- When the user tells you a durable fact about themselves or how they like to work, note it so the distiller keeps it.

Layout: `10-Daily/` one note per day · `20-Projects/<owner>/<repo>/` README, `scopes/<scope>/README.md`, `sessions/`, `decisions/`, `reviews/<owner>--<repo>-pr-<n>.md`, `review-lens.md` · `30-Decisions/` cross-project decisions · `40-Atoms/` single-concept notes (`review-*.md` are review rules).
