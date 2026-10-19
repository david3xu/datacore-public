export interface ComponentPackagePaths {
  readonly runtimePackage: string;
  readonly coordinatorPackage: string;
  readonly gatewayPackage: string;
}

export interface ComponentVersions {
  readonly runtime: string;
  readonly coordinator: string;
  readonly gateway: string;
}

export interface TokenReplacementOptions {
  readonly bundleDir: string;
  readonly versions: ComponentVersions;
  readonly files?: readonly string[];
}
