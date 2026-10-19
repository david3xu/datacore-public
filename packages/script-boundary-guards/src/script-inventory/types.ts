export type Category =
  | "thin-wrapper"
  | "guard"
  | "proof-orchestrator"
  | "operator-orchestrator"
  | "packaging-orchestrator"
  | "migration-helper"
  | "legacy-python-exception";

export interface ScriptEntry {
  readonly category: Category;
  readonly owner: string;
  readonly implementation?: string;
  readonly notes: string;
}
