// Parses JSON request bodies with the feature HTTP error contract.
import { PermanentError } from "../../platform/errors/index.js";

const STATUS_UNPROCESSABLE = 422;

export async function readRequestJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new PermanentError(
      "Request body must be valid JSON.",
      STATUS_UNPROCESSABLE,
      { field: "body" },
    );
  }
}
