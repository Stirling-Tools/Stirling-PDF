# Docker Setup for Stirling-PDF

Stirling-PDF ships as a single container with the React frontend embedded and the API on port
8080. Variants differ in the image flavour and the tools baked in.

## Using Taskfile (Recommended)

All Docker commands can be run from the project root using [Task](https://taskfile.dev/):

```bash
task docker:build            # Build standard image
task docker:build:fat        # Build fat image (all features)
task docker:build:ultra-lite # Build ultra-lite image
task docker:build:slim       # Build slim image (OSS core flavour)
task docker:build:backend    # Build backend-only image (no embedded frontend)
task docker:build:frontend   # Build frontend-only image
task docker:build:engine     # Build engine image
task docker:up               # Start standard compose stack
task docker:up:fat           # Start fat compose stack
task docker:up:ultra-lite    # Start ultra-lite compose stack
task docker:up:slim          # Start slim compose stack
task docker:down             # Stop the standard compose stack
task docker:logs             # Tail the standard compose stack logs
```

## Directory Structure

```
docker/
├── base/              # Shared runtime base image
├── embedded/          # Embedded-frontend images (frontend served by the app)
│   ├── Dockerfile             # Standard
│   ├── Dockerfile.fat         # Fat (all features, bundled detection model)
│   ├── Dockerfile.ultra-lite  # Ultra-lite (minimal tools)
│   ├── Dockerfile.slim        # Slim (OSS core flavour: no proprietary/security/db)
│   ├── Dockerfile.distroless  # Distroless runtime variant
│   └── compose/               # Compose files for the published latest-* images
├── backend/           # Backend-only image (split deployment)
├── frontend/          # nginx frontend-only image (split deployment)
├── engine/            # Python AI engine image
└── compose/           # Compose files for local builds
    ├── docker-compose.yml            # Standard
    ├── docker-compose.ultra-lite.yml # Ultra-lite
    ├── docker-compose.fat.yml        # Fat
    └── docker-compose-unified-*.yml  # Legacy split/unified examples
```

## Usage

From the project root directory:

```bash
# Standard version
docker compose -f docker/compose/docker-compose.yml up --build

# Ultra-lite version
docker compose -f docker/compose/docker-compose.ultra-lite.yml up --build

# Fat version
docker compose -f docker/compose/docker-compose.fat.yml up --build

# Slim version
docker compose -f docker/embedded/compose/docker-compose-latest-slim.yml up --build
```

The application is then available at http://localhost:8080.

The split docker/backend/Dockerfile (API on 8080) and docker/frontend/Dockerfile (nginx on 80)
images are built by the backend/frontend tasks for deployments that separate the tiers.

## Variants and Memory Limits

The startup script sizes the JVM heap from the container memory limit (MaxRAMPercentage 55-70%
depending on limit). A container with no memory limit is sized from host RAM, so keep a limit set
in Compose (or pass `-m`/`--memory`).

| Variant | Dockerfile | Compose example | Compose memory limit |
| --- | --- | --- | --- |
| Standard | docker/embedded/Dockerfile | docker/compose/docker-compose.yml | 4G |
| Fat | docker/embedded/Dockerfile.fat | docker/compose/docker-compose.fat.yml | 6G |
| Ultra-lite | docker/embedded/Dockerfile.ultra-lite | docker/compose/docker-compose.ultra-lite.yml | 2G |
| Slim | docker/embedded/Dockerfile.slim | docker/embedded/compose/docker-compose-latest-slim.yml | 4G |

The published `docker/embedded/compose/docker-compose-latest-*.yml` examples use smaller limits
for their target images (1G ultra-lite, 4G fat).

## Configuration

- **Memory Limits**: adjust `deploy.resources.limits.memory` per variant; leave headroom for
  native tools (Ghostscript, OCR, LibreOffice) and the JVM metaspace.
- **JVM options**: `JAVA_BASE_OPTS` replaces the image defaults (`_JVM_OPTS`); `JAVA_CUSTOM_OPTS`
  appends flags to the active options. Leave both unset to use the image's tuned defaults and
  dynamic memory sizing.
- **Custom Ports**: modify port mappings in the compose files.
- **Volumes**: `/configs` (settings, cache), `/logs`, and `/usr/share/tessdata` (custom Tesseract
  data, copied into the image's tessdata directory at startup) are bind-mounted by the examples.
- **Slim**: the slim image is the OSS core flavour (no proprietary project, Spring Security/SAML
  or database stack). It is not a security-locked variant; keep `SECURITY_ENABLELOGIN` unset or
  `"false"` since login is unavailable.
