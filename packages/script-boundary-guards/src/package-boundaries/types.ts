export interface Finding {
  readonly path: string;
  readonly message: string;
}

export interface LifecycleCandidate extends Finding {
  readonly tokens: readonly string[];
}
