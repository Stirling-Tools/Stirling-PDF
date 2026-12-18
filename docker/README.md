# Docker Setup for Stirling-PDF

This directory contains the organized Docker configurations for the split frontend/backend architecture.

## Using Taskfile (Recommended)

All Docker commands can be run from the project root using [Task](https://taskfile.dev/):

```bash
task docker:build            # Build standard image
task docker:build:fat        # Build fat image (all features)
task docker:build:ultra-lite # Build ultra-lite image
task docker:build:frontend   # Build frontend-only image
task docker:build:engine     # Build engine image
task docker:up               # Start standard compose stack
task docker:up:fat           # Start fat compose stack
task docker:up:ultra-lite    # Start ultra-lite compose stack
task docker:down             # Stop all running stacks
task docker:logs             # Tail compose logs
```

## Directory Structure

```
docker/
├── backend/           # Backend Docker files
│   ├── Dockerfile            # Standard backend
│   ├── Dockerfile.ultra-lite # Minimal backend
│   └── Dockerfile.fat        # Full-featured backend
├── frontend/          # Frontend Docker files
│   ├── Dockerfile     # React/Vite frontend with nginx
│   ├── nginx.conf     # Nginx configuration
│   └── entrypoint.sh  # Dynamic backend URL setup
└── compose/           # Docker Compose files
    ├── docker-compose.yml           # Standard setup
    ├── docker-compose.ultra-lite.yml # Ultra-lite setup
    └── docker-compose.fat.yml       # Full-featured setup
```

## Usage

### Separate Containers (Recommended)

From the project root directory:

```bash
# Standard version
docker-compose -f docker/compose/docker-compose.yml up --build

# Ultra-lite version
docker-compose -f docker/compose/docker-compose.ultra-lite.yml up --build

# Fat version
docker-compose -f docker/compose/docker-compose.fat.yml up --build
```


## Access Points

- **Frontend**: http://localhost:3000
- **Backend API (debugging)**: http://localhost:8080 (TODO: Remove in production)
- **Backend API (via frontend)**: http://localhost:3000/api/*

## Configuration

- **Backend URL**: Set `VITE_API_BASE_URL` environment variable for custom backend locations
- **Custom Ports**: Modify port mappings in docker-compose files
- **Memory Limits**: Adjust memory limits per variant (2G ultra-lite, 4G standard, 6G fat)

### Trust a private certificate authority (HTTPS / OIDC)

For an internal or self-signed CA, mount its public PEM certificate into
`/certificates` with a `.crt` extension and enable the Eclipse Temurin
certificate importer:

```yaml
services:
  stirling-pdf:
    environment:
      USE_SYSTEM_CA_CERTS: "1"
    volumes:
      - ./certs/internal-root.crt:/certificates/internal-root.crt:ro
```

Add these settings to your existing Stirling-PDF Compose service.
Temurin runs during container startup and imports the CA into the JVM
truststore, allowing Java HTTPS clients (including OIDC discovery) to
trust services signed by that CA.

The container's startup user must be able to write to `TMPDIR` (by default
`/tmp/stirling-pdf`). The entrypoint creates that directory before CA import,
including when a writable tmpfs is mounted at `/tmp`. For a custom non-root
UID, make sure the directory is writable by that UID (for example, use a
writable tmpfs mounted at `/tmp`). Also retain the usual writable Stirling-PDF
application directories.

A read-only root filesystem **with root startup** is not supported by this
Temurin CA import: Temurin copies mounted certificates into
`/usr/local/share/ca-certificates` and runs `update-ca-certificates`,
which requires additional writable system paths. Non-root startup skips the
system CA update and only configures Java trust; other tools such as `curl`
do not automatically trust the mounted CA. Do not mount CA private keys.

### [Google Drive Integration](https://developers.google.com/workspace/drive/picker/guides/overview)

- **VITE_GOOGLE_DRIVE_CLIENT_ID**: [OAuth 2.0 Client ID](https://console.cloud.google.com/auth/clients/create)
- **VITE_GOOGLE_DRIVE_API_KEY**: [Create New API](https://console.cloud.google.com/apis)
- **VITE_GOOGLE_DRIVE_APP_ID**: This is your [project number](https://console.cloud.google.com/iam-admin/settings) in the GoogleCloud Settings

## Development vs Production

- **Development**: Keep backend port 8080 exposed for debugging
- **Production**: Remove backend port exposure, use only frontend proxy

