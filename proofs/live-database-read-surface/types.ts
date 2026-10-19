export interface ProofOptions {
  readonly runtimeUrl: string;
  readonly token: string;
  readonly databaseUrl: string;
  readonly project: string;
  readonly psqlPath: string;
  readonly psqlSslRootCert: string;
  readonly searchQuery: string;
}

export interface HttpResult {
  readonly status: number;
  readonly body: unknown;
}

export interface SurfaceCheck {
  readonly surface: string;
  readonly ok: boolean;
  readonly detail: string;
}
