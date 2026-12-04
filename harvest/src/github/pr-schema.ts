import { Schema } from "effect"

/** A GitHub actor. `__typename` distinguishes bots. */
export const ActorSchema = Schema.Struct({
  login: Schema.String,
  __typename: Schema.String,
})

/** Page info shared by every connection. */
export const PageInfoSchema = Schema.Struct({
  hasNextPage: Schema.Boolean,
  endCursor: Schema.NullOr(Schema.String),
})

/** One changed file. */
export const FileNodeSchema = Schema.Struct({
  path: Schema.String,
  additions: Schema.Int,
  deletions: Schema.Int,
})

/** One review submission. A null body is an empty review. `commit` is absent on some pending reviews. */
export const ReviewNodeSchema = Schema.Struct({
  author: Schema.NullOr(ActorSchema),
  state: Schema.String,
  body: Schema.NullOr(Schema.String),
  submittedAt: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  url: Schema.String,
  commit: Schema.optional(Schema.NullishOr(Schema.Struct({ oid: Schema.String }))),
})

/** One review-thread comment. */
export const ThreadCommentSchema = Schema.Struct({
  id: Schema.String,
  author: Schema.NullOr(ActorSchema),
  body: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  diffHunk: Schema.NullOr(Schema.String),
  url: Schema.String,
})

/** One conversation comment. */
export const IssueCommentSchema = Schema.Struct({
  id: Schema.String,
  author: Schema.NullOr(ActorSchema),
  body: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  url: Schema.String,
})

/** The first page of comments inside a thread. */
export const CommentConnectionSchema = Schema.Struct({
  pageInfo: PageInfoSchema,
  nodes: Schema.NullOr(Schema.Array(Schema.NullOr(ThreadCommentSchema))),
})

/** One review thread. */
export const ThreadNodeSchema = Schema.Struct({
  id: Schema.String,
  isResolved: Schema.Boolean,
  isOutdated: Schema.Boolean,
  path: Schema.String,
  line: Schema.NullOr(Schema.Int),
  originalLine: Schema.NullOr(Schema.Int),
  comments: CommentConnectionSchema,
})

/**
 * Wraps a node schema in a connection. Exported schemas below use this shape inline
 * so each GraphQL payload has its own decoder.
 */
function connection<S extends Schema.Top>(item: S) {
  return Schema.Struct({
    pageInfo: PageInfoSchema,
    nodes: Schema.NullOr(Schema.Array(Schema.NullOr(item))),
  })
}

const CommitWrap = Schema.Struct({
  commit: Schema.Struct({
    oid: Schema.String,
    messageHeadline: Schema.optional(Schema.NullishOr(Schema.String)),
    committedDate: Schema.optional(Schema.NullishOr(Schema.String)),
    statusCheckRollup: Schema.optional(Schema.NullishOr(Schema.Unknown)),
  }),
})

const PullSchema = Schema.Struct({
  title: Schema.String,
  url: Schema.String,
  state: Schema.String,
  merged: Schema.Boolean,
  mergedAt: Schema.NullOr(Schema.String),
  additions: Schema.Int,
  deletions: Schema.Int,
  changedFiles: Schema.Int,
  baseRefName: Schema.String,
  headRefName: Schema.optional(Schema.String),
  headRefOid: Schema.optional(Schema.String),
  body: Schema.optional(Schema.NullishOr(Schema.String)),
  isDraft: Schema.optional(Schema.Boolean),
  createdAt: Schema.optional(Schema.String),
  updatedAt: Schema.optional(Schema.String),
  author: Schema.NullOr(ActorSchema),
  labels: Schema.optional(Schema.Struct({
    nodes: Schema.NullOr(Schema.Array(Schema.NullOr(Schema.Struct({ name: Schema.String })))),
  })),
  commits: Schema.optional(Schema.Struct({
    nodes: Schema.NullOr(Schema.Array(Schema.NullOr(CommitWrap))),
  })),
  files: connection(FileNodeSchema),
  reviews: connection(ReviewNodeSchema),
  reviewThreads: connection(ThreadNodeSchema),
  comments: connection(IssueCommentSchema),
})

/** The `data` object of the first pull-request query. */
export const InitialDataSchema = Schema.Struct({
  repository: Schema.NullOr(Schema.Struct({
    pullRequest: Schema.NullOr(PullSchema),
  })),
})

/** A later page of files. */
export const FilesDataSchema = Schema.Struct({
  repository: Schema.NullOr(Schema.Struct({
    pullRequest: Schema.NullOr(Schema.Struct({
      files: connection(FileNodeSchema),
    })),
  })),
})

/** A later page of reviews. */
export const ReviewsDataSchema = Schema.Struct({
  repository: Schema.NullOr(Schema.Struct({
    pullRequest: Schema.NullOr(Schema.Struct({
      reviews: connection(ReviewNodeSchema),
    })),
  })),
})

/** A later page of threads. */
export const ThreadsDataSchema = Schema.Struct({
  repository: Schema.NullOr(Schema.Struct({
    pullRequest: Schema.NullOr(Schema.Struct({
      reviewThreads: connection(ThreadNodeSchema),
    })),
  })),
})

/** A later page of conversation comments. */
export const IssueCommentsDataSchema = Schema.Struct({
  repository: Schema.NullOr(Schema.Struct({
    pullRequest: Schema.NullOr(Schema.Struct({
      comments: connection(IssueCommentSchema),
    })),
  })),
})

/** A later page of comments on one thread. */
export const ThreadCommentsDataSchema = Schema.Struct({
  node: Schema.NullOr(Schema.Struct({
    comments: connection(ThreadCommentSchema),
  })),
})

/** `gh api user`. */
export const UserSchema = Schema.Struct({
  login: Schema.String,
})

/** GraphQL envelope. `data` is decoded again with the query's schema. Success responses omit `errors`. */
export const EnvelopeSchema = Schema.Struct({
  data: Schema.optional(Schema.NullishOr(Schema.Unknown)),
  errors: Schema.optional(Schema.NullishOr(Schema.Array(Schema.Struct({
    message: Schema.String,
  })))),
})
