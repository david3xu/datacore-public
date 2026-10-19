import type { RuntimeIdentityResolution } from "../runtime/client.js";

interface CacheEntry {
  readonly expiresAt: number;
  readonly value: RuntimeIdentityResolution;
}

function buildCacheKey(bearerToken: string, forwardedAgentId?: string): string {
  return `${bearerToken}\n${forwardedAgentId ?? ""}`;
}

export class RuntimeIdentityCache {
  private readonly entries = new Map<string, CacheEntry>();

  constructor(
    private readonly ttlMs: number,
    private readonly maxEntries: number,
  ) {}

  private evictExpired(now: number): void {
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt <= now) {
        this.entries.delete(key);
      }
    }
  }

  async resolve(
    input: {
      readonly bearerToken: string;
      readonly forwardedAgentId?: string;
    },
    resolver: (
      input: {
        readonly bearerToken: string;
        readonly forwardedAgentId?: string;
      },
    ) => Promise<RuntimeIdentityResolution>,
  ): Promise<RuntimeIdentityResolution> {
    const now = Date.now();
    this.evictExpired(now);
    const key = buildCacheKey(input.bearerToken, input.forwardedAgentId);
    const cached = this.entries.get(key);

    if (cached) {
      this.entries.delete(key);
      this.entries.set(key, cached);
      return cached.value;
    }

    const resolved = await resolver(input);
    this.entries.set(key, {
      expiresAt: now + this.ttlMs,
      value: resolved,
    });

    while (this.entries.size > this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      this.entries.delete(oldestKey);
    }

    return resolved;
  }
}
