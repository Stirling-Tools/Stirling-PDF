# syntax=docker/dockerfile:1.5

# uv resolves the venv here so its ~52MB binary stays out of the runtime image.
FROM python:3.13-slim-bookworm@sha256:f0fa218d5b06f9b9235024fa061cde2cb141f726de52134471053d2d9b5324a3 AS builder
COPY --from=ghcr.io/astral-sh/uv:0.13.7@sha256:96f40d3904aad8d0bd010539001d36c8e2188b981e1334471a90c4a1d93bb490 /uv /uvx /bin/
# A downloaded Python stays in the builder and leaves the venv dangling, so fail on a version mismatch.
ENV UV_PYTHON_DOWNLOADS=never

WORKDIR /app/engine
COPY engine/pyproject.toml engine/uv.lock ./
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --frozen --no-dev --no-install-project --group engine

FROM python:3.13-slim-bookworm@sha256:f0fa218d5b06f9b9235024fa061cde2cb141f726de52134471053d2d9b5324a3 AS runtime

# Created before the COPYs so they land owned; a later chown -R duplicates the venv layer.
RUN set -eux; \
    apt-get update; \
    apt-get upgrade -y --no-install-recommends; \
    rm -rf /var/lib/apt/lists/*; \
    # The runtime installs nothing: drop apt/dpkg/tar/gzip and their metadata \
    # with the package-manager tree so only the venv and interpreter remain. \
    rm -rf /usr/lib/apt /usr/lib/dpkg /usr/libexec/dpkg /usr/share/dpkg \
           /usr/share/bash-completion/completions/apt /usr/share/bug/apt \
           /usr/share/lintian/profiles/dpkg /etc/apt /etc/dpkg \
           /var/lib/apt /var/lib/dpkg /var/log/apt /var/cache/apt; \
    rm -f /usr/bin/apt /usr/bin/apt-cache /usr/bin/apt-cdrom /usr/bin/apt-config \
          /usr/bin/apt-get /usr/bin/apt-key /usr/bin/apt-mark \
          /usr/bin/dpkg /usr/bin/dpkg-deb /usr/bin/dpkg-divert \
          /usr/bin/dpkg-maintscript-helper /usr/bin/dpkg-query \
          /usr/bin/dpkg-realpath /usr/bin/dpkg-split /usr/bin/dpkg-statoverride \
          /usr/bin/dpkg-trigger /usr/bin/tar /usr/bin/gzip \
          /usr/lib/*-linux-gnu/libapt-pkg.so* /usr/lib/*-linux-gnu/libapt-private.so* \
          /var/log/dpkg.log; \
    groupadd --system --gid 1000 stirling; \
    useradd --system --uid 1000 --gid 1000 --home /app/engine stirling; \
    mkdir -p /app/engine/data; \
    chown stirling:stirling /app/engine /app/engine/data

WORKDIR /app/engine
COPY --from=builder --chown=stirling:stirling /app/engine/.venv ./.venv
# settings.py resolves ENGINE_ROOT to /app/engine, so .env must sit here.
COPY --chown=stirling:stirling engine/.env ./
COPY --chown=stirling:stirling engine/src/ ./src/

ENV PATH="/app/engine/.venv/bin:$PATH"
ENV PYTHONUNBUFFERED=1
ENV STIRLING_ENGINE_WORKERS=4
ENV STIRLING_ENGINE_PORT=5001
# Fail closed: without a secret the document routes trust caller-supplied X-User-Id.
# Set STIRLING_ENGINE_SHARED_SECRET (the backend sends it as X-Engine-Auth), or false to opt out.
ENV STIRLING_ENGINE_REQUIRE_AUTH=true

# `stirling` resolves from the working directory.
WORKDIR /app/engine/src
USER stirling

EXPOSE 5001

HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD ["python", "-c", "import os,sys,urllib.request; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:%s/health' % os.environ.get('STIRLING_ENGINE_PORT','5001'), timeout=4).status==200 else 1)"]

CMD ["sh", "-c", "exec uvicorn stirling.api.app:app --host 0.0.0.0 --port ${STIRLING_ENGINE_PORT:-5001} --workers ${STIRLING_ENGINE_WORKERS:-4}"]
