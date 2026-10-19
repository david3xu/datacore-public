export function requireValue(argv: readonly string[], index: number): string {
  const value = argv[index + 1];
  if (!value) throw new Error(`${argv[index]} requires a value`);
  return value;
}

export function parseArgs(
  argv: readonly string[],
  options: { readonly stripPrefix?: boolean } = {},
): Record<string, string> {
  const values: Record<string, string> = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith("--")) throw new Error(`Unexpected argument: ${arg}`);
    const key = options.stripPrefix ? arg.slice(2) : arg;
    values[key] = requireValue(argv, index);
    index += 1;
  }
  return values;
}

export async function readStdin(): Promise<string> {
  return await new Response(Bun.stdin.stream()).text();
}
