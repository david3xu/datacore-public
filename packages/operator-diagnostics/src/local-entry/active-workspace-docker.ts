// Parse Docker Compose container output for active-workspace discovery.
interface RawDockerPsRow {
  readonly id: string;
  readonly name: string;
  readonly image: string;
  readonly ports: string;
  readonly createdAt: string;
  readonly composeProject: string;
}

// docker ps tab-separated format. The parser expects fields in this order.
const DOCKER_PS_FORMAT_FIELDS = ["{{.ID}}", "{{.Names}}", "{{.Image}}", "{{.Ports}}", "{{.CreatedAt}}", '{{.Label "com.docker.compose.project"}}'] as const;
const DOCKER_PS_FORMAT = DOCKER_PS_FORMAT_FIELDS.join("\\t");

export function dockerPsArgs(): readonly string[] {
  return ["docker", "ps", "--format", DOCKER_PS_FORMAT];
}

export function isDockerDaemonError(stderr: string): boolean {
  return /Cannot connect to the Docker daemon|docker: command not found|Is the docker daemon running|executable file not found/i.test(stderr);
}

export function parseDockerPsRows(stdout: string): RawDockerPsRow[] {
  const rows: RawDockerPsRow[] = [];
  for (const rawLine of stdout.split("\n")) {
    const line = rawLine.replace(/\r$/, "");
    if (!line.trim()) continue;
    const fields = line.split("\t");
    if (fields.length < DOCKER_PS_FORMAT_FIELDS.length) continue;
    rows.push({
      id: fields[0],
      name: fields[1],
      image: fields[2],
      ports: fields[3],
      createdAt: fields[4],
      composeProject: fields[5],
    });
  }
  return rows;
}

/**
 * Extract host-side TCP ports a container has published. Exposed (`<port>/tcp`)
 * without an address-to-port binding is excluded.
 */
export function extractPublishedHostPorts(portsField: string): readonly string[] {
  const ports = new Set<string>();
  const re = /(?:\d{1,3}(?:\.\d{1,3}){3}|\[::\]):(\d+)->/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(portsField)) !== null) {
    ports.add(match[1]);
  }
  return [...ports];
}
