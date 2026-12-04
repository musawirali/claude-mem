/**
 * The `org:` qualifier, or nothing when the org is empty.
 */
function scope(org: string): string {
  return org.length === 0 ? "" : `org:${org} `
}

/**
 * Pull requests I reviewed, not ones I opened. The date qualifier is added by the window search.
 */
export function reviewedQuery(org: string, login: string): string {
  return `${scope(org)}type:pr reviewed-by:${login} -author:${login}`
}

/**
 * Pull requests I commented on, not ones I opened.
 */
export function commenterQuery(org: string, login: string): string {
  return `${scope(org)}type:pr commenter:${login} -author:${login}`
}

/**
 * Open, non-draft pull requests where my review is requested, including through a team.
 */
export function teamReviewQuery(org: string, login: string): string {
  return `${scope(org)}is:open type:pr -is:draft review-requested:${login}`
}

/**
 * Open, non-draft pull requests where I was requested directly.
 */
export function directReviewQuery(org: string, login: string): string {
  return `${scope(org)}is:open type:pr -is:draft user-review-requested:${login}`
}
