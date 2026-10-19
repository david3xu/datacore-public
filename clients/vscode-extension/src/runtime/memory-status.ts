import type { RuntimeConnection } from "./runtime-connection";

// Canonical, honest memory and search status. Milestone 2 does not perform real
// memory or search, so this never reports memory as used. When the Runtime is
// reachable the capability is "not supported" on the published surface; when it
// is not reachable the capability is "unavailable". One place defines both the
// machine value carried in task metadata and the human-readable copy.

export const MEMORY_STATUS_NOT_SUPPORTED = "not_supported";
export const MEMORY_STATUS_UNAVAILABLE = "unavailable";

export interface MemoryStatus {
  // Machine value placed in task metadata (memory_status).
  readonly value: string;
  // Header line copy.
  readonly headline: string;
  // Transcript line copy appended on submit.
  readonly transcript: string;
  // Always false in this milestone; no memory is ever consulted.
  readonly used: boolean;
}

export function deriveMemoryStatus(connection: RuntimeConnection | undefined): MemoryStatus {
  if (connection !== undefined && connection.kind === "reachable") {
    return {
      value: MEMORY_STATUS_NOT_SUPPORTED,
      headline: "Not supported on this Runtime surface",
      transcript: "Memory: not used - not supported on this Runtime surface.",
      used: false,
    };
  }
  return {
    value: MEMORY_STATUS_UNAVAILABLE,
    headline: "Unavailable (Runtime disconnected)",
    transcript: "Memory: unavailable - Runtime disconnected.",
    used: false,
  };
}
