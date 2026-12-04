/** `never` is the only value production constructs. The other union member is for a test Layer. */
export type FileProtocol = "never" | "always"

/** Production git refuses `file://`. */
export const FILE_PROTOCOL_NEVER: "never" = "never"
