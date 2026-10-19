# Release

This document is the operator-facing release path for the shipped
runtime artifact.

## Release authority

- Runtime version source: `package.json` `version`
- Canonical image repository source: `package.json` `datacore.imageRepository`
- Customer release bar: `SETUP.md` §6
- Distribution and licensing posture: `docs/product/licensing-and-distribution.md`
- Governing customer terms: `LICENSE` (MIT) + `RELEASES/<version>.md`

Everything else should derive from those.

## Historical note

Prior artifacts retain their original terms. This public source snapshot and
new artifacts built from it use MIT under ADR 0030.

## Cut a release

1. Update `package.json` `version`.
2. From the repo root, run `bun run install:workspace` so local
   dependencies match the same workspace graph used by CI, Docker, and
   publish/release proofs.
3. Run `bun run generate:contracts` so `contracts/http/openapi.yaml`
   picks up the version mechanically.
4. Create or update `RELEASES/<version>.md` so the release carries its
   governing terms and artifact posture explicitly.
5. Run `bun run check`. For the full DB-backed verification lane, also
   run `bun run check:db` (or confirm root
   `.github/workflows/runtime-check.yml` is green for the same revision).
6. Build locally if you want a pre-push sanity check:

```bash
docker build -f services/runtime/Dockerfile -t datacore:dev .
bun run release-bar
bun run upgrade-proof
bun run rotate-proof
DATACORE_BR_PROJECT=<operator-selected-project> bun run backup-restore-proof
bun run observability-proof
bun run build:customer-bundle
```

If port `43123` is already in use on the laptop, run
`DATACORE_UPGRADE_HOST_PORT=<free-port> bun run upgrade-proof` so the
upgrade proof can boot its isolated stack without colliding with an
existing Runtime.

7. Confirm the operator-selected image repository and access policy. Do not
   publish to a registry implicitly or assume access to previous private images.
8. Confirm images and bundles carry LICENSE (MIT), its copyright notice,
   and the release notes. EULA.md remains a compatibility copy of MIT terms.
9. Review the exact release tree and history for secrets and private information.
10. Commit the release changes.
11. Create and push a git tag matching the runtime version, for example:

```bash
git tag v0.1.3
git push origin v0.1.3
```

## What the publish workflow proves

Root `.github/workflows/runtime-publish.yml` is the release gate.

On `main` pushes it:

1. installs dependencies from the repo-root workspace using the
   committed root `bun.lock`
2. builds the Runtime image locally with the same Dockerfile
3. runs:
   - `bun run release-bar`
   - `DATACORE_BR_PROJECT=runtime-backup-restore-proof bun run backup-restore-proof`
   - `bun run observability-proof`

On `v*` tag releases it additionally:

1. runs `bun run upgrade-proof` before publishing, proving the
   adjacent-version in-place upgrade path on the same Postgres volume
2. builds and pushes the multi-arch image to the canonical image
   repository
3. captures the pushed digest
4. re-pulls/verifies the published digest, not a local build alias
5. builds `datacore-<version>-customer-bundle.tar.gz` and publishes it
   as a release asset with a `.sha256` checksum file

It does **not** prove package visibility by itself. Registry
visibility and package-write access are still release checklist items
because the tagged release path must authenticate to the package
registry.

If that workflow is green on the pushed release tag, the artifact that
would ship is the artifact that was verified.

The customer bundle release asset contains only:

- `.env.example`
- `docker-compose.yml`
- `install-datacore.sh`
- `USER-GUIDE.md`
- `EULA.md`
- `RELEASES/<version>.md`

That release asset is the preferred direct-to-customer install artifact
for operators who prefer packaged installation over a source build.

`bun run release-bar` now validates that the current
`RELEASES/<version>.md` file exists and that its customer-facing
sections (`Added`, `Changed`, `Removed`, `Security`, and
`Upgrade procedure`) are present and non-empty before the runtime proof
starts.

The default shipped image is now the compiled customer target. The
Dockerfile retains `--target runtime-source` for local troubleshooting,
but that target is not the intended customer artifact.

The shipped image also carries:

- `/app/EULA.md`
- `/app/RELEASES/`
- OCI labels pointing at the in-image EULA and release-note locations

For customer installs, prefer the exact release tag over `latest`.
`latest` is useful as an operator convenience marker; the customer-safe
reference is the exact released image tag, for example
`${DATACORE_IMAGE_REPOSITORY:-datacore}:0.1.3`.

## Verified upgrade path

The adjacent-version upgrade proof is:

```bash
bun run upgrade-proof
```

What it proves:

1. the immediately prior release tag builds successfully
2. the prior image can populate real customer-like data on a fresh
   Postgres volume
3. the current image can replace that prior image on the **same**
   Postgres volume
4. startup migrations complete successfully on the upgraded runtime
5. previously-written events and shared task state remain intact
6. the full six-box release bar still passes after the upgrade

Customer-facing manual procedure for an adjacent upgrade:

1. Take a backup using the documented backup procedure.
2. Edit `.env` and set `DATACORE_IMAGE` to the new exact release tag.
3. Run `docker compose up -d`.
4. Wait for `curl http://localhost:43123/ready` to return `200`.
5. Run the normal post-upgrade checks you already use for this runtime:
   health, ready, search, and a bounded event read.

The automated proof above is the CI gate for tagged releases. The
manual procedure is the operator-facing equivalent.

## Manual published-image verification

If you need to verify an already-published image outside the tag flow:

```bash
DATACORE_RB_IMAGE=${DATACORE_IMAGE_REPOSITORY:-datacore}:latest bun run release-bar
DATACORE_ROTATE_IMAGE=${DATACORE_IMAGE_REPOSITORY:-datacore}:latest bun run rotate-proof
DATACORE_BR_IMAGE=${DATACORE_IMAGE_REPOSITORY:-datacore}:latest DATACORE_BR_PROJECT=<operator-selected-project> bun run backup-restore-proof
DATACORE_OBS_IMAGE=${DATACORE_IMAGE_REPOSITORY:-datacore}:latest bun run observability-proof
```
