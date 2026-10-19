# Workspace Tooling Package

Shared workspace install, package-test, path, environment, readiness,
operator-process, timestamp, and error-message utilities.

Ownership:

- workspace install orchestration used by the repo root install command
- workspace package-test entrypoint used by repo-level package verification
- host binary resolution and shared home-path expansion
- environment-file parsing, loopback policy, readiness probes, and secret-safe logs
- generic Error-to-message conversion and caller-supplied fallbacks for errors
- pretty JSON output and permissive JSON array projection
- whole-second ISO timestamp formatting for shared service output
- project workspace-map parsing and presence checks; MCP stdio-to-HTTP proxy helpers

Does not own:

- product runtime behavior
- service-specific checks
- Docker or deployment orchestration

Public surface:

- `@datacore/workspace-tooling` for `runWorkspaceInstall` and
  `runWorkspacePackageTests`; the root facade exposes only those runners and
  their option types
- host utilities: `cli-args`, `paths`, `resolve-binary`, `env-file`, `loopback`,
  `project-workspaces`, `http-readiness`, `structured-log`,
  `secret-redaction`, `error-message`, `time`, `json`, and
  `mcp-stdio-http-proxy`

The `project-workspaces` subpath parses the host bridge map and checks whether a
project has a configured path. It does not infer or emit workspace remediation.

The root shell commands invoke `src/install/index.ts` and
`src/package-tests/index.ts` directly. Tests and implementation code import
focused helpers from their owning `src/` modules.
