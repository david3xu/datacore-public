export type CommandHandler = (command: string | undefined, rest: readonly string[]) => Promise<number | undefined>;

export async function dispatchCommand(
  handlers: readonly CommandHandler[],
  command: string | undefined,
  rest: readonly string[],
): Promise<number | undefined> {
  for (const handler of handlers) {
    const result = await handler(command, rest);
    if (result !== undefined) return result;
  }
  return undefined;
}
