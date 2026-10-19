type RuntimeAgentTokenCommand =
  | { readonly kind: "revoke"; readonly agentId: string }
  | { readonly kind: "create"; readonly agentId: string; readonly scopes: string };

export function runtimeAgentTokenCommandArgs(command: RuntimeAgentTokenCommand): readonly string[] {
  const agentIdArgument = `--agent-id=${command.agentId}`;
  return command.kind === "revoke"
    ? ["agent-revoke", agentIdArgument]
    : ["agent-create", agentIdArgument, `--scopes=${command.scopes}`];
}
