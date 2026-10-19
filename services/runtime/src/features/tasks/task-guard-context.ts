import type { StorageAdapter } from "../../adapters/storage/contract.js";
import type { RuntimeCurrentSourceConfig } from "../../platform/config/index.js";
import type { StoredEvent } from "../../platform/events/envelope.js";
import type { TaskView } from "./types.js";

export interface TaskGuardContext {
  readonly completionEvidenceGateProjects: ReadonlySet<string>;
  readonly eventStore: StorageAdapter;
  readonly runtimeCurrentSource: RuntimeCurrentSourceConfig;
  readonly runtimeCurrentSourceGateProjects: ReadonlySet<string>;
  readonly readExistingTask: (project: string | undefined, taskId: string) => Promise<TaskView>;
  readonly readExistingTaskHistory: (project: string | undefined, taskId: string) => Promise<readonly StoredEvent[]>;
}
