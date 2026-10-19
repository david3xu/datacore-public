import { readOptionalString } from "@datacore/lifecycle-vocabulary";

export function readProjectQuery(url: URL, fallback: string): string {
  return readOptionalString(url.searchParams.get("project")) ?? fallback;
}

export function readQueryLimit(url: URL, fallback: number): number {
  return Number(url.searchParams.get("limit") ?? fallback);
}
