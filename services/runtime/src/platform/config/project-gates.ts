/**
 * Whether a project is covered by a project-scoped gate list. "*" covers every
 * project.
 *
 * Every *_GATE_PROJECTS setting is matched through this one rule. Before it
 * existed only the worker-launcher preflight understood "*"; the task evidence,
 * runtime current-source, MCP schema-audit, task-history memory and
 * require-explicit-project gates matched literal names only, so on a real
 * deployment they could only be enabled by listing every project by name.
 *
 * Kept dependency-free so low-level modules (event envelopes) can use it without
 * importing the whole config module.
 */
export function projectGateIncludes(gateProjects: Iterable<string>, project: string): boolean {
  for (const gateProject of gateProjects) {
    if (gateProject === "*" || gateProject === project) return true;
  }
  return false;
}
