/** The three states the note frontmatter allows. */
export type NoteState = "open" | "merged" | "closed"

/**
 * Maps a GraphQL pull request state onto the note's three values.
 * `merged: true` wins, because a merged PR's state is the fact the note records.
 */
export function noteState(state: string, merged: boolean): NoteState {
  if (merged || state === "MERGED") return "merged"
  if (state === "CLOSED") return "closed"
  return "open"
}
