import { parseObservationOptions } from "./args";
import { createObservation } from "./create";

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  const result = await createObservation(parseObservationOptions(argv));
  console.log(`ready1-observation: wrote ${result.outPath}`);
  console.log(`ready1-observation: wrote ${result.docOut}`);
  return 0;
}
