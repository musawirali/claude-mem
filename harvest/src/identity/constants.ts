/** Shared list of workspace marker file names. One name per line. */
export const MARKERS_FILE = "workspace-markers.txt"

/** Shared list of project manifest file names. One name per line. */
export const MANIFESTS_FILE = "project-manifests.txt"

/** Directory next to the bundle, or under `plugin/` in a source checkout. */
export const SHARED_DIR = "shared"

/** Root manifest whose `workspaces` key marks a monorepo. */
export const PACKAGE_JSON = "package.json"

/** Root manifest whose `[workspace]` line marks a monorepo. */
export const CARGO_TOML = "Cargo.toml"

/** Top-level `package.json` key. Nested keys do not count. */
export const WORKSPACES_KEY = "workspaces"

/** The only Cargo line that marks a workspace. `[workspace.package]` does not. */
export const CARGO_WORKSPACE_LINE = "[workspace]"

/** Suffix stripped from a remote's last segment, matched case-insensitively. */
export const GIT_SUFFIX = ".git"

/** Logged once when either shared identity list is missing. */
export const LISTS_MISSING = "ERROR shared list missing"
