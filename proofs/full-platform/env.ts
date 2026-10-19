import { readFileSync, writeFileSync } from "node:fs";

export function updateEnvContent(content: string, replacements: Record<string, string>): string {
  const seen = new Set<string>();
  const lines = content.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  const updated = lines.map((line) => {
    for (const [key, value] of Object.entries(replacements)) {
      if (line.startsWith(`${key}=`)) {
        seen.add(key);
        return `${key}=${value}`;
      }
    }
    return line;
  });
  for (const [key, value] of Object.entries(replacements)) {
    if (!seen.has(key)) updated.push(`${key}=${value}`);
  }
  return `${updated.join("\n")}\n`;
}

export function updateEnvFile(path: string, replacements: Record<string, string>): void {
  writeFileSync(path, updateEnvContent(readFileSync(path, "utf8"), replacements), "utf8");
}
