import { StringDecoder } from "node:string_decoder"
import { describe, expect, test } from "bun:test"
import { finishNul, pushNul, writeNulChunk, type NulBuild } from "../../src/code/stream-nul.ts"

describe("nul stream", () => {
  test("a path split across chunks stays one path", () => {
    const build: NulBuild = { parts: [], tail: "" }
    pushNul(build, "apps/web")
    pushNul(build, "/src\0libs")
    pushNul(build, "/util\0")
    finishNul(build)
    expect(build.parts).toEqual(["apps/web/src", "libs/util"])
  })

  test("a non-ASCII path split inside a multibyte character stays one path", () => {
    const bytes = Buffer.from("café\0", "utf8")
    const at = bytes.indexOf(0xc3) + 1
    const build: NulBuild = { parts: [], tail: "" }
    const decoder = new StringDecoder("utf8")
    writeNulChunk(build, decoder, bytes.subarray(0, at))
    writeNulChunk(build, decoder, bytes.subarray(at))
    pushNul(build, decoder.end())
    finishNul(build)
    expect(build.parts).toEqual(["café"])
  })
})
