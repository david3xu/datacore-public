export interface WriteConfigOptions {
  readonly outputPath: string;
  readonly serverName: string;
  readonly bridgeScript: string;
  readonly applyMode: boolean;
}

export interface VerifyConfigOptions {
  readonly configPath: string;
  readonly serverName: string;
  readonly bridgeScript: string;
}
