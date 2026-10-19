import { createServer } from "node:net";

/** Canonical loopback host for local service, bootstrap, and proof tooling. */
export const LOCAL_LOOPBACK_HOST = "127.0.0.1";

export async function allocateLoopbackPort(
  failureMessage = "Failed to allocate a free local port.",
): Promise<number> {
  return await new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, LOCAL_LOOPBACK_HOST, () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close(() => reject(new Error(failureMessage)));
        return;
      }
      server.close((error) => error ? reject(error) : resolve(address.port));
    });
  });
}

export function buildLocalHttpBaseUrl(port: string): string {
  return `http://${LOCAL_LOOPBACK_HOST}:${port}`;
}

export function buildLocalReadyUrl(port: string): string {
  return `${buildLocalHttpBaseUrl(port)}/ready`;
}
