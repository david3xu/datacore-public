FROM oven/bun:1.3-alpine AS build

WORKDIR /opt/datacore-platform

COPY package.json bun.lock ./
COPY packages ./packages
COPY clients ./clients
COPY services/coordinator/package.json ./services/coordinator/package.json
COPY services/gateway/package.json ./services/gateway/package.json
# Every root workspace's manifest must be present for the frozen install to
# match bun.lock; the host worker bridge became a workspace in 694aa02.
COPY deploy/host-worker-bridge/package.json ./deploy/host-worker-bridge/package.json
COPY services/runtime/package.json ./services/runtime/package.json
RUN bun install --frozen-lockfile

WORKDIR /opt/datacore-platform/services/gateway

COPY services/gateway/tsconfig.json ./tsconfig.json
COPY services/gateway/src ./src
COPY services/gateway/support ./support
COPY services/gateway/config ./config
COPY services/gateway/deploy ./deploy
RUN bun run typecheck
RUN bun build src/index.ts --target=bun --outfile dist/index.js
RUN bun build support/openai-compatible-stub.ts --target=bun --outfile dist/openai-compatible-stub.js

FROM oven/bun:1.3-alpine AS runtime

WORKDIR /opt/datacore-platform

RUN apk add --no-cache curl tini

WORKDIR /opt/datacore-platform/services/gateway

COPY --from=build /opt/datacore-platform/services/gateway/dist ./dist
COPY --from=build /opt/datacore-platform/services/gateway/config ./config
COPY --from=build /opt/datacore-platform/services/gateway/deploy ./deploy
COPY --from=build /opt/datacore-platform/services/gateway/package.json ./package.json

EXPOSE 4210

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["bun", "run", "dist/index.js"]
