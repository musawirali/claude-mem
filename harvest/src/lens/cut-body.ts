import { BODY_CUT_SUFFIX, BODY_MAX_CHARS } from "./constants.ts"

/**
 * Cuts a classifier-facing body at 8,000 characters and marks the cut.
 * The marker sits after those characters, so the classifier can see the body was shortened.
 */
export const cutBody = (body: string): string =>
  body.length > BODY_MAX_CHARS ? `${body.slice(0, BODY_MAX_CHARS)}${BODY_CUT_SUFFIX}` : body
