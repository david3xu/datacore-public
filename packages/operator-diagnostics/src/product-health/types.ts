import type { ProductReadinessSeverity, ReadinessEventRecord } from "../product-readiness/events.ts";

export interface SupportBundleArgs {
  readonly healthDir: string;
  readonly outDir: string;
}

export interface TaskDraftArgs {
  readonly events: string;
  readonly jsonOut: string;
  readonly markdownOut: string;
  readonly summary: string;
}

export type ProductHealthSeverity = Exclude<ProductReadinessSeverity, "info">;
export type ProductHealthLaneName = "quick" | "artifact" | "local-edition" | "release";

export type GateEvent = ReadinessEventRecord & {
  readonly command: string;
  readonly log: string;
};

export interface ProductHealthArgs {
  readonly ciMode: boolean;
  readonly runArtifact: boolean;
  readonly runLocalEdition: boolean;
  readonly runQuick: boolean;
  readonly runRelease: boolean;
}

export interface ProductHealthGate {
  readonly command: string;
  readonly gate: string;
  readonly severity: ProductHealthSeverity;
}

export interface ProductHealthPaths {
  readonly artifactDir: string;
  readonly eventsPath: string;
  readonly exitCodePath: string;
  readonly summaryPath: string;
  readonly taskDraftJsonPath: string;
  readonly taskDraftMarkdownPath: string;
}

export interface ProductHealthRunOptions extends ProductHealthArgs {
  readonly rootDir: string;
}

export interface ProductHealthCommandInput {
  readonly command: string;
  readonly logPath: string;
  readonly rootDir: string;
}

export interface ProductHealthDependencies {
  readonly buildSupportBundle: (args: SupportBundleArgs) => string;
  readonly createTaskDrafts: (args: TaskDraftArgs) => { readonly draftCount: number };
  readonly log: (message: string) => void;
  readonly runCommand: (input: ProductHealthCommandInput) => Promise<boolean>;
}
