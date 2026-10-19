export interface NormalizedGatewayRequest {
  readonly input: string;
  readonly model: string;
  readonly provider: string;
  readonly requestId: string;
}

export interface GatewayUsageRecord {
  readonly input_tokens: number;
  readonly output_tokens: number;
  readonly total_tokens: number;
}

export interface ProviderAdapterResult {
  readonly outputText: string;
  readonly usage: GatewayUsageRecord;
}

export interface ProviderAdapter {
  readonly provider: string;
  execute(request: NormalizedGatewayRequest): Promise<ProviderAdapterResult>;
}
