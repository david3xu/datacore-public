export function parseHeader(header: string): [string, string] {
  const separator = header.indexOf(":");
  if (separator <= 0) throw new Error(`Expected HTTP header in "Name: value" form: ${header}`);
  return [header.slice(0, separator), header.slice(separator + 1).trim()];
}
