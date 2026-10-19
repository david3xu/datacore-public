import { isRunnableTaskStatus } from "@datacore/lifecycle-vocabulary";

import type { RuntimeTask } from "./types.ts";

export function projectOrScope(
  inputProject: string | undefined,
  projectScope: string | undefined,
): string | undefined {
  return inputProject !== undefined ? inputProject : projectScope;
}

export function requireWorkProject(
  inputProject: string | undefined,
  operation: string,
): string {
  const project = inputProject?.trim();
  if (!project) {
    throw new Error(`${operation} requires an explicit project.`);
  }
  return project;
}

export function filterRunnableTasks(
  tasks: readonly RuntimeTask[],
  dispatchFilter: ((task: RuntimeTask) => boolean) | undefined,
): readonly RuntimeTask[] {
  return tasks.filter((task) =>
    isRunnableTaskStatus(task.status) && (!dispatchFilter || dispatchFilter(task)));
}
