FROM oven/bun:1.3-alpine AS build

WORKDIR /opt/datacore-platform

COPY package.json bun.lock ./
COPY packages ./packages
COPY clients ./clients
COPY deploy/workers/compose ./deploy/workers/compose
COPY deploy/workers/ai-team ./deploy/workers/ai-team
COPY services/coordinator/package.json ./services/coordinator/package.json
COPY services/gateway/package.json ./services/gateway/package.json
# Every root workspace's manifest must be present for the frozen install to
# match bun.lock; the host worker bridge became a workspace in 694aa02.
COPY deploy/host-worker-bridge/package.json ./deploy/host-worker-bridge/package.json
COPY services/runtime/package.json ./services/runtime/package.json
RUN bun install --frozen-lockfile

WORKDIR /opt/datacore-platform/services/coordinator

COPY services/coordinator/tsconfig.json ./tsconfig.json
COPY services/coordinator/src ./src
COPY services/coordinator/deploy ./deploy
RUN bun run typecheck
RUN bun build src/index.ts --target=bun --outfile dist/index.js
RUN bun build /opt/datacore-platform/packages/worker-runtime/index.ts --target=bun --outfile /opt/datacore-platform/packages/worker-runtime/index.js

FROM oven/bun:1.3-alpine AS runtime

WORKDIR /opt/datacore-platform

RUN apk add --no-cache curl tini \
    && mkdir -p /opt/datacore-platform/deploy/workers/compose /var/lib/datacore/coordinator

COPY deploy/workers/compose ./deploy/workers/compose
COPY deploy/workers/ai-team ./deploy/workers/ai-team
COPY --from=build /opt/datacore-platform/packages/worker-runtime/index.js ./packages/worker-runtime/index.js

WORKDIR /opt/datacore-platform/services/coordinator

COPY --from=build /opt/datacore-platform/services/coordinator/dist ./dist
COPY --from=build /opt/datacore-platform/services/coordinator/deploy ./deploy
COPY --from=build /opt/datacore-platform/services/coordinator/package.json ./package.json

EXPOSE 44110

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["bun", "run", "dist/index.js"]
