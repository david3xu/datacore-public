import { basename, join } from "node:path";
import { existsSync } from "node:fs";
import { CHECK_DOCS_DISPLAY_COMMAND } from "../script-surface";
import { scanMarkdownFiles } from "./authority-files";
import {
  allowedRootOperationsDocs,
  allowedRootProductDocs,
  historicalArchitectureDocs,
  historicalOpsDocs,
  supersededOpsDocs,
  supersededProductDocs,
} from "./authority-policy";

export function checkActiveDocCuration(resolvedRoot: string): string[] {
  const errors: string[] = [];

  if (scanMarkdownFiles(join(resolvedRoot, "docs", "reviews")).length > 0) {
    errors.push("docs/reviews/: active review markdown belongs under docs/archive/reviews/ so it cannot compete with current authority docs.");
  }
  for (const name of supersededOpsDocs) {
    if (existsSync(join(resolvedRoot, "docs", "operations", name))) errors.push(`docs/operations/${name}: fixed READY1 evidence belongs under docs/archive/operations/ so active operations docs stay limited to current runbooks, gates, and checklists.`);
  }
  for (const name of supersededProductDocs) {
    if (existsSync(join(resolvedRoot, "docs", "product", name))) errors.push(`docs/product/${name}: landed bundle records belong under docs/archive/product/ so active product docs stay limited to current targets and open bundles.`);
  }
  for (const name of historicalOpsDocs) {
    if (existsSync(join(resolvedRoot, "docs", "operations", name))) errors.push(`docs/operations/${name}: historical migration procedures belong under docs/archive/operations/ so active operations docs stay limited to current runbooks and cutover authority.`);
  }
  for (const name of historicalArchitectureDocs) {
    if (existsSync(join(resolvedRoot, "docs", "architecture", name))) errors.push(`docs/architecture/${name}: executed migration records belong under docs/archive/architecture/ so active architecture docs stay limited to current structure and contract guidance.`);
  }

  for (const path of scanMarkdownFiles(join(resolvedRoot, "docs", "product"))) {
    const name = basename(path);
    if (!allowedRootProductDocs.has(name)) errors.push(`docs/product/${name}: active root product docs are a curated authority surface; archive landed/history-only notes or update docs/documentation-map.md and ${CHECK_DOCS_DISPLAY_COMMAND} deliberately.`);
  }
  for (const path of scanMarkdownFiles(join(resolvedRoot, "docs", "operations"))) {
    const name = basename(path);
    if (!allowedRootOperationsDocs.has(name)) errors.push(`docs/operations/${name}: active root operations docs are a curated authority surface; archive history-only notes or update docs/documentation-map.md and ${CHECK_DOCS_DISPLAY_COMMAND} deliberately.`);
  }

  return errors;
}
