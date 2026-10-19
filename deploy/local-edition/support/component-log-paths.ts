import { mkdirSync } from "node:fs";
import { join } from "node:path";

/** Standard Local Edition structured log file under `$DATACORE_HOME/logs/<component>/`. */
export function componentLogFile(datacoreHome: string, component: string, filename: string): string {
  const dir = join(datacoreHome, "logs", component);
  mkdirSync(dir, { recursive: true });
  return join(dir, filename);
}

export function configureComponentLogFile(
  env: NodeJS.ProcessEnv,
  datacoreHome: string,
  component: string,
  filename: string,
): string {
  const path = componentLogFile(datacoreHome, component, filename);
  env.DATACORE_LOG_FILE = path;
  return path;
}
