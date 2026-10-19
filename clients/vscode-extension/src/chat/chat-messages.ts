export type ChatWebviewMessage =
  | { readonly type: "sendPrompt"; readonly prompt: string }
  | { readonly type: "attachSelection" }
  | { readonly type: "removeSelection" }
  | { readonly type: "refreshLinkedTask" };

export function isChatWebviewMessage(value: unknown): value is ChatWebviewMessage {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  if (record.type === "sendPrompt") {
    return typeof record.prompt === "string";
  }
  return (
    record.type === "attachSelection" ||
    record.type === "removeSelection" ||
    record.type === "refreshLinkedTask"
  );
}
