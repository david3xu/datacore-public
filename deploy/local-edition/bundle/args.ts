function requireValue(argv: readonly string[], index: number): string {
  const value = argv[index + 1];
  if (!value) throw new Error(`${argv[index]} requires a value`);
  return value;
}

export function parseArgs(argv: readonly string[]): Record<string, string> {
  const values: Record<string, string> = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith("--")) throw new Error(`Unexpected argument: ${arg}`);
    values[arg] = requireValue(argv, index);
    index += 1;
  }
  return values;
}
