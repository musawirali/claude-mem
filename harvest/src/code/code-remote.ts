import { Context, Effect, Layer } from "effect"
import { canonicalUrl, codeHost } from "./git-host.ts"
import { FILE_PROTOCOL_NEVER, type FileProtocol } from "./file-protocol.ts"

/** Where a clone reads from, and whether `file://` is allowed. */
export class CodeRemote extends Context.Service<
  CodeRemote,
  {
    readonly urlFor: (owner: string, repo: string) => string
    readonly fileProtocol: FileProtocol
  }
>()("harvest/CodeRemote") {}

/**
 * The production remote. `fileProtocol` is the literal `never`, not an env var.
 */
export function liveCodeRemote(env: Readonly<Record<string, string | undefined>>): {
  readonly urlFor: (owner: string, repo: string) => string
  readonly fileProtocol: "never"
} {
  const host = codeHost(env)
  return {
    urlFor: (owner, repo) => host === null ? "" : canonicalUrl(owner, repo, host),
    fileProtocol: FILE_PROTOCOL_NEVER,
  }
}

/** Live layer. Reads `GH_HOST` for the hostname and nothing else. */
export const CodeRemoteLive = Layer.effect(
  CodeRemote,
  Effect.sync(() => liveCodeRemote(process.env)),
)
