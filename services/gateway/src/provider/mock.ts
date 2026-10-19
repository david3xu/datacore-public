import type {
  NormalizedGatewayRequest,
  ProviderAdapter,
  ProviderAdapterResult,
} from "./contract.js";

function countTokens(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) {
    return 0;
  }
  return trimmed.split(/\s+/u).length;
}

export class MockProviderAdapter implements ProviderAdapter {
  readonly provider = "mock";

  async execute(request: NormalizedGatewayRequest): Promise<ProviderAdapterResult> {
    const outputText = `mock:${request.model}:${request.input}`;
    const inputTokens = countTokens(request.input);
    const outputTokens = countTokens(outputText);

    return {
      outputText,
      usage: {
        input_tokens: inputTokens,
        output_tokens: outputTokens,
        total_tokens: inputTokens + outputTokens,
      },
    };
  }
}
