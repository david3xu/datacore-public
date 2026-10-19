# G7 co-located latency probe image, for infra/hosted/latency-probe.bicep.
# See infra/README.md "The probe image's contract". This is not the shipped
# customer image (services/runtime/Dockerfile) -- it runs Runtime from
# source for one throwaway measurement against a throwaway scratch database,
# never for production, and is never pointed at the real datacore database.
#
# Build from the repo root:
#   docker build -f infra/hosted/probe/Dockerfile -t g7-probe .

FROM oven/bun:1.3-alpine AS build

WORKDIR /app

# Same install pattern as services/runtime/Dockerfile: the committed
# workspace lockfile expects every workspace member's package.json present,
# so all three services plus clients are copied even though only runtime's
# source is needed below.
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

COPY services/runtime/src ./services/runtime/src
COPY services/runtime/contracts ./services/runtime/contracts
COPY services/runtime/tsconfig.json ./services/runtime/tsconfig.json
COPY proofs/append-latency ./proofs/append-latency

RUN apk add --no-cache postgresql16-client curl bash

ENV DATACORE_RUNTIME_ROOT=/app/services/runtime
ENV DATACORE_PLATFORM_CONTRACTS_ROOT=/app/packages/platform-contracts/contracts

COPY infra/hosted/probe/entrypoint.sh /app/entrypoint.sh
COPY infra/hosted/probe/diagnose.sh /app/diagnose.sh
RUN chmod +x /app/entrypoint.sh /app/diagnose.sh

WORKDIR /app
ENTRYPOINT ["/app/entrypoint.sh"]
