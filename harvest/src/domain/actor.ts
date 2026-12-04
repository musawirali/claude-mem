/** A GitHub account on a review or comment. `typename` is the GraphQL `__typename`. */
export interface Actor {
  readonly login: string
  readonly typename: string
}
