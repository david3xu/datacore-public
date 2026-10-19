import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { resolvePlatformRoot } from "../paths.ts";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolvePlatformRoot(SCRIPT_DIR);
export const DEFAULT_OUT_DIR = join(ROOT, ".tmp", "product-doctor");
export const DEFAULT_WORKSPACE_ROOT = join(ROOT, "..");
export const DEFAULT_MODE = "runtime-front-door";
