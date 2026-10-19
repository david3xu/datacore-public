import { readFileSync, writeFileSync } from "node:fs";

export function updateEnvContent(content: string, replacements: Record<string, string>): string {
  const lines = content.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  return `${lines
    .map((line) => {
      if (!line.includes("=") || line.trimStart().startsWith("#")) return line;
      const key = line.split("=", 1)[0];
      return key in replacements ? `${key}=${replacements[key]}` : line;
    })
    .join("\n")}\n`;
}

export function updateEnvFile(path: string, replacements: Record<string, string>): void {
  writeFileSync(path, updateEnvContent(readFileSync(path, "utf8"), replacements), "utf8");
}
