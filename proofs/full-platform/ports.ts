import { createServer, Server } from "node:net";

function listen(host: string, port: number): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen({ host, ipv6Only: host === "::", port }, () => resolve(server));
  });
}

function isIpv6Unavailable(error: unknown): boolean {
  const code = (error as { code?: unknown }).code;
  return code === "EAFNOSUPPORT" || code === "EADDRNOTAVAIL" || code === "ENOTSUP";
}

async function reservePort(): Promise<{ port: number; servers: Server[] }> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    let server4: Server | undefined;
    let server6: Server | undefined;
    try {
      server4 = await listen("0.0.0.0", 0);
      const address = server4.address();
      if (!address || typeof address === "string") throw new Error("Could not inspect allocated port");
      try {
        server6 = await listen("::", address.port);
        return { port: address.port, servers: [server4, server6] };
      } catch (error) {
        if (isIpv6Unavailable(error)) {
          return { port: address.port, servers: [server4] };
        }
        throw error;
      }
    } catch (error) {
      lastError = error;
      server4?.close();
      server6?.close();
    }
  }
  throw new Error(`Could not reserve a free proof port after 100 attempts: ${lastError instanceof Error ? lastError.message : String(lastError)}`);
}

export async function allocatePorts(count: number): Promise<number[]> {
  const ports: number[] = [];
  const servers: Server[] = [];
  try {
    for (let index = 0; index < count; index += 1) {
      const reservation = await reservePort();
      ports.push(reservation.port);
      servers.push(...reservation.servers);
    }
    return ports;
  } finally {
    for (const server of servers) server.close();
  }
}
