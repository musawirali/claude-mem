import { describe, expect, test } from "bun:test"
import { hotSpots, spotsForFiles } from "../../src/memory/hot-spots.ts"

describe("hot spots", () => {
  test("needs 3 of my threads across 2 pull requests in one parent directory", () => {
    const spots = hotSpots([
      { pr: 1, path: "src/a.ts" },
      { pr: 1, path: "src/b.ts" },
      { pr: 2, path: "src/c.ts" },
      { pr: 1, path: "lib/d.ts" },
      { pr: 2, path: "lib/e.ts" },
    ])
    expect(spots).toEqual([{ dir: "src", myThreads: 3, prs: 2 }])
    expect(spotsForFiles(spots, ["src/new.ts", "README.md"]).map((spot) => spot.dir)).toEqual(["src"])
    expect(spotsForFiles(spots, ["lib/new.ts"])).toEqual([])
  })
})
