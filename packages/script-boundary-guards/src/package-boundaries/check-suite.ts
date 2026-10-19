import {
  checkDeployTopologyBoundaries,
  checkLifecycleVocabularyBoundaries,
  checkMemoryToolsInternalLayout,
  checkNoSharedSourceImports,
  checkOperatorDiagnosticsProbeBoundaries,
  checkRootTestsBoundaries,
  checkRuntimeClientBoundaries,
  checkScriptBoundaryGuardInternalLayout,
  checkServiceLifecycleStorageBoundaries,
  checkWorkingNotesAuthorityBoundaries,
} from "./checks";
import type { Finding } from "./types";

const boundaryChecks = [
  checkNoSharedSourceImports,
  checkRuntimeClientBoundaries,
  checkOperatorDiagnosticsProbeBoundaries,
  checkServiceLifecycleStorageBoundaries,
  checkDeployTopologyBoundaries,
  checkWorkingNotesAuthorityBoundaries,
  checkLifecycleVocabularyBoundaries,
  checkRootTestsBoundaries,
  checkMemoryToolsInternalLayout,
  checkScriptBoundaryGuardInternalLayout,
] as const;

export function runBoundaryChecks(): Finding[] {
  return boundaryChecks.flatMap((check) => check());
}
