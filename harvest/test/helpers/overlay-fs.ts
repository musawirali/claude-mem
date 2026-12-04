import type { FileSystem } from "effect"

/**
 * A filesystem that keeps every real method and replaces the ones in `patch`.
 */
export function overlayFs(
  real: FileSystem.FileSystem,
  patch: Partial<FileSystem.FileSystem>,
): FileSystem.FileSystem {
  return new Proxy(real, {
    get(target, property, receiver) {
      if (Object.hasOwn(patch, property)) {
        const replaced: unknown = Reflect.get(patch, property)
        return replaced
      }
      const value: unknown = Reflect.get(target, property, receiver)
      if (typeof value === "function") return value.bind(target)
      return value
    },
  })
}
