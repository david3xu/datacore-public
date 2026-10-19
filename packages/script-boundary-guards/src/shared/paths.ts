import { join } from "node:path";

export const rootDir = process.env.DATACORE_PLATFORM_ROOT?.trim() || join(import.meta.dir, "..", "..", "..", "..");
export const scriptsDir = join(rootDir, "scripts");
