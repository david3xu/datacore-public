// Validate and prepare the Notion database required by vault synchronization.
import type { JsonObject } from "../json.ts";
import type { NotionClient } from "./client.ts";
import { recordField } from "./response-shape.ts";

const REQUIRED_PROPERTIES = {
  "File path": "rich_text",
  "Content hash": "rich_text",
  "Vault area": "rich_text",
  Source: "rich_text",
  "Synced at": "date",
} as const;

export async function prepareDatabaseForSync(
  client: NotionClient,
  databaseId: string,
): Promise<{ readonly titleProperty: string }> {
  const database = await client.get(`databases/${databaseId}`);
  const properties = recordField(database, "properties");
  const titleProperty = Object.entries(properties).find(([, property]) => {
    return property.type === "title";
  })?.[0];

  if (!titleProperty) {
    throw new Error("Notion database must have a title property.");
  }

  const missing: JsonObject = {};
  for (const [name, type] of Object.entries(REQUIRED_PROPERTIES)) {
    const property = properties[name];
    if (!property) {
      missing[name] = { [type]: {} };
      continue;
    }
    if (property.type !== type) {
      throw new Error(`Notion database property "${name}" must be type "${type}", found "${String(property.type)}".`);
    }
  }

  if (Object.keys(missing).length > 0) {
    await client.patch(`databases/${databaseId}`, { properties: missing });
  }

  return { titleProperty };
}
