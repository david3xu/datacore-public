import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const REQUIRED_RELEASE_NOTE_SECTIONS = [
  "Added",
  "Changed",
  "Removed",
  "Security",
  "Upgrade procedure",
] as const;

function extractSectionBody(source: string, heading: string): string | null {
  const normalized = source.replace(/\r\n/g, "\n");
  const marker = `## ${heading}\n`;
  const start = normalized.indexOf(marker);
  if (start === -1) {
    return null;
  }
  const bodyStart = start + marker.length;
  const nextHeading = normalized.indexOf("\n## ", bodyStart);
  const body = nextHeading === -1
    ? normalized.slice(bodyStart)
    : normalized.slice(bodyStart, nextHeading);
  return body.trim();
}

function releaseNotesPath(repoRoot: string, version: string): string {
  return join(repoRoot, "RELEASES", `${version}.md`);
}

export function validateReleaseNotes(
  repoRoot: string,
  version: string,
): { readonly path: string; readonly version: string } {
  const path = releaseNotesPath(repoRoot, version);
  if (!existsSync(path)) {
    throw new Error(`Missing required release notes file ${path}.`);
  }

  const source = readFileSync(path, "utf8");
  for (const section of REQUIRED_RELEASE_NOTE_SECTIONS) {
    const body = extractSectionBody(source, section);
    if (body === null) {
      throw new Error(`Release notes ${path} are missing required section "## ${section}".`);
    }
    if (body.length === 0) {
      throw new Error(`Release notes ${path} have an empty required section "## ${section}".`);
    }
  }

  return { path, version };
}
