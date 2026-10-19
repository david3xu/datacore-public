export const activeAuthorityDocRoots = ["README.md", "docs"] as const;
export const nonAuthorityDocRoots = ["docs/archive", "docs/working-notes"] as const;
/** Governed by its own status vocabulary; see docs/phd-research/00-meta/documentation-rules.md. */
export const independentlyGovernedDocRoots = ["docs/phd-research"] as const;
export const workingNoteStatus = "Status: working note, not an authority document";
export const forbiddenWorkingNoteAuthorityReferences = [
  "docs/working-notes/",
  "working-notes/",
] as const;
