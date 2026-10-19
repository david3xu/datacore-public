# Datacore runtime container.
#
# Multi-stage build: deps + source in the build stage, then either a
# source-running target for local troubleshooting or the compiled
# customer target that strips readable TypeScript from the shipped
# image. See ADR 0006 for the shipping choice.
#
# Build:   docker build -f services/runtime/Dockerfile -t datacore .
# Run:     docker run --rm -p 43123:43123 --env-file .env datacore
# Compose: see deploy/compose/docker-compose.example.yml

# ─── Build stage ──────────────────────────────────────────────────────
# Pinned to a specific Bun minor so a future bun image bump cannot
# silently change build behavior. Update by editing this line, not by
# tracking `latest`.
FROM oven/bun:1.3-alpine AS build

WORKDIR /app

# Install dependencies first so dependency layers are cached
# independently of source changes. The committed text lockfile is now a
# REQUIRED release artifact, so builds fail loudly if it is missing or
# out of sync.
COPY package.json bun.lock ./
COPY packages ./packages
COPY clients ./clients
COPY services/coordinator/package.json ./services/coordinator/package.json
COPY services/gateway/package.json ./services/gateway/package.json
# Every root workspace's manifest must be present for the frozen install to
# match bun.lock; the host worker bridge became a workspace in 694aa02.
COPY deploy/host-worker-bridge/package.json ./deploy/host-worker-bridge/package.json
COPY services/runtime/package.json ./services/runtime/package.json
# `bun install` includes devDependencies by default; omitting
# `--production` keeps typescript and bun-types available for the
# build-time `bun run typecheck` below. (--production is a boolean flag
# in bun; it does not take a value.)
RUN bun install --frozen-lockfile

WORKDIR /app/services/runtime

# Copy the parts of the repo the runtime actually needs at startup.
# - src/                    source tree used for typecheck and compile
# - contracts/              loaded by validation/index.ts at startup
# - tsconfig.json           used by typecheck step in CI
# - package.json            runtime identity source
# - EULA.md + RELEASES/     governing customer terms and release notes
COPY services/runtime/src ./src
COPY services/runtime/contracts ./contracts
COPY services/runtime/tsconfig.json ./tsconfig.json
COPY services/runtime/EULA.md ./EULA.md
COPY services/runtime/LICENSE ./LICENSE
COPY services/runtime/RELEASES ./RELEASES
COPY packages/platform-contracts /app/packages/platform-contracts

# Static check at build time. tsc --noEmit catches type errors,
# missing imports, and broken references before the image ships. It
# does not start the runtime; runtime-side errors (contract load,
# schema compile, DB connection) only surface on first launch. The
# image healthcheck below catches those.
RUN bun run typecheck

# Compile the standalone runtime binary that the shipped image uses.
RUN bun run build

# ─── Source-running debug target (not shipped by default) ────────────
FROM oven/bun:1.3-alpine AS runtime-source

RUN apk add --no-cache curl tini \
    && mkdir -p /var/lib/datacore \
    && chown -R bun:bun /var/lib/datacore

WORKDIR /app
COPY --from=build --chown=bun:bun /app /app
WORKDIR /app/services/runtime
ENV DATACORE_RUNTIME_ROOT=/app/services/runtime
ENV DATACORE_PLATFORM_CONTRACTS_ROOT=/app/packages/platform-contracts/contracts
USER bun
EXPOSE 43123
ENTRYPOINT ["/sbin/tini", "--", "bun", "run", "src/index.ts"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD curl -fsS "http://localhost:${DATACORE_HTTP_PORT:-43123}/health" || exit 1
LABEL org.opencontainers.image.title="datacore" \
      org.opencontainers.image.description="Datacore runtime debug target — interpreted source path." \
      org.opencontainers.image.licenses="MIT" \
      io.datacore.legal.eula-path="/app/EULA.md" \
      io.datacore.release-notes-dir="/app/RELEASES"

# ─── Runtime stage ────────────────────────────────────────────────────
# Shipped customer image: compiled binary plus runtime assets, but no
# readable TypeScript source tree.
FROM alpine:3.20 AS runtime

RUN apk add --no-cache curl tini libstdc++ ca-certificates \
    && addgroup -S datacore \
    && adduser -S -G datacore datacore \
    && mkdir -p /app/contracts /app/assets/postgres /app/packages/platform-contracts/contracts /var/lib/datacore \
    && chown -R datacore:datacore /app /var/lib/datacore

WORKDIR /app

COPY --from=build --chown=datacore:datacore /app/services/runtime/dist/datacore /app/datacore
COPY --from=build --chown=datacore:datacore /app/services/runtime/contracts /app/contracts
COPY --from=build --chown=datacore:datacore /app/packages/platform-contracts/contracts /app/packages/platform-contracts/contracts
COPY --from=build --chown=datacore:datacore /app/services/runtime/package.json /app/package.json
COPY --from=build --chown=datacore:datacore /app/services/runtime/EULA.md /app/EULA.md
COPY --from=build --chown=datacore:datacore /app/services/runtime/LICENSE /app/LICENSE
COPY --from=build --chown=datacore:datacore /app/services/runtime/RELEASES /app/RELEASES
COPY --from=build --chown=datacore:datacore /app/services/runtime/src/adapters/storage/postgres/schema.sql /app/assets/postgres/schema.sql

ENV DATACORE_RUNTIME_ROOT=/app
ENV DATACORE_PLATFORM_CONTRACTS_ROOT=/app/packages/platform-contracts/contracts

USER datacore

# Locked port from docs/architecture/DIRECTORY.md. Override at runtime
# with -e DATACORE_HTTP_PORT or via .env. EXPOSE is documentation only;
# it does not publish the port.
EXPOSE 43123

# tini handles PID 1 reaping so SIGINT/SIGTERM forwarded by docker stop
# reach the bun process and trigger the runtime shutdown handler.
ENTRYPOINT ["/sbin/tini", "--", "/app/datacore"]

# Image-level healthcheck for `docker run` (compose has its own). The
# port substitution mirrors the env-driven default in the compose file
# so the two stay aligned on the locked default.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD curl -fsS "http://localhost:${DATACORE_HTTP_PORT:-43123}/health" || exit 1

LABEL org.opencontainers.image.title="datacore" \
      org.opencontainers.image.description="Datacore runtime — compiled customer image without readable source." \
      org.opencontainers.image.licenses="MIT" \
      io.datacore.legal.eula-path="/app/EULA.md" \
      io.datacore.release-notes-dir="/app/RELEASES"
