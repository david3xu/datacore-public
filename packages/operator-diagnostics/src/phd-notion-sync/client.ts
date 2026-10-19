import { fetchOperatorHttpJson } from "../http/requests.ts";
import { isJsonObject } from "@datacore/runtime-contracts/json";
import { type JsonObject } from "../json.ts";
import { sleep } from "@datacore/workspace-tooling/time";

const NOTION_VERSION = "2022-06-28";
type NotionMethod = "GET" | "PATCH" | "POST";

export class NotionClient {
  constructor(private readonly token: string) {}

  async get(pathname: string): Promise<JsonObject> {
    return this.request("GET", pathname);
  }

  async post(pathname: string, body: JsonObject): Promise<JsonObject> {
    return this.request("POST", pathname, body);
  }

  async patch(pathname: string, body: JsonObject): Promise<JsonObject> {
    return this.request("PATCH", pathname, body);
  }

  private async request(method: NotionMethod, pathname: string, body?: JsonObject): Promise<JsonObject> {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const response = await fetchOperatorHttpJson(`https://api.notion.com/v1/${pathname}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.token}`,
          "Notion-Version": NOTION_VERSION,
        },
        payload: body,
      });
      const text = await response.text();

      if (response.status === 429 && attempt < 3) {
        const retryAfter = Number(response.headers.get("retry-after") ?? "1");
        await sleep(Math.max(retryAfter, 1) * 1000);
        continue;
      }

      if (response.status < 200 || response.status >= 300) {
        throw new Error(`Notion API ${method} ${pathname} failed (${response.status}): ${text}`);
      }

      if (!text) return {};
      const parsed: unknown = JSON.parse(text);
      if (!isJsonObject(parsed)) {
        throw new Error(`Notion API ${method} ${pathname} returned a non-object response.`);
      }
      return parsed;
    }

    throw new Error(`Notion API ${method} ${pathname} exceeded retry limit.`);
  }
}
