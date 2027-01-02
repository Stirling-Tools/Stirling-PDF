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

# Assemble the runtime tree on the same Python base so ldd can resolve every
# native extension's system library before the distroless copy.
FROM python:3.13-slim-bookworm@sha256:f0fa218d5b06f9b9235024fa061cde2cb141f726de52134471053d2d9b5324a3 AS staging
COPY --from=builder /app/engine/.venv /app/engine/.venv
COPY engine/src/ /app/engine/src/
COPY engine/.env /app/engine/.env
COPY docker/engine/entrypoint.py /app/engine/entrypoint.py
RUN set -eux; \
    MULTIARCH=$(dpkg --print-architecture | sed -e 's/amd64/x86_64/' -e 's/arm64/aarch64/')-linux-gnu; \
    mkdir -p /staging/app/engine/data "/staging/usr/lib/$MULTIARCH" /staging/etc/ssl/certs; \
    cp -a /app/engine/.venv /staging/app/engine/; \
    cp -a /app/engine/src /staging/app/engine/; \
    cp -a /app/engine/.env /app/engine/entrypoint.py /staging/app/engine/; \
    printf 'root:x:0:0:root:/root:/sbin/nologin\nnobody:x:65534:65534:nobody:/nonexistent:/sbin/nologin\nnonroot:x:65532:65532:nonroot:/home/nonroot:/sbin/nologin\nstirling:x:1000:1000:stirling:/app/engine:/sbin/nologin\n' > /staging/etc/passwd; \
    printf 'root:x:0:\nnobody:x:65534:\ntty:x:5:\nstaff:x:50:\nnonroot:x:65532:\nstirling:x:1000:\n' > /staging/etc/group; \
    cp -a /etc/ssl/certs/ca-certificates.crt /staging/etc/ssl/certs/ 2>/dev/null || true; \
    ln -sf /usr/bin/python3.13 /staging/app/engine/.venv/bin/python; \
    sed -i 's|^home = .*|home = /usr/bin|' /staging/app/engine/.venv/pyvenv.cfg; \
    find /staging/app/engine/.venv -name '*.so' -type f -exec ldd {} + 2>/dev/null \
      | grep '=> /' | awk '{print $3}' | sort -u \
      | while read lib; do \
          case "$lib" in \
            */libc.so.*|*/libm.so.*|*/libdl*|*/libpthread*) ;; \
            *) real=$(readlink -f "$lib"); \
               case "$real" in \
                 /staging/app/engine/.venv/*) ;; \
                 *) bn=$(basename "$real"); \
                    cp -a "$real" "/staging/usr/lib/$MULTIARCH/" 2>/dev/null || true; \
                    [ "$(basename "$lib")" != "$bn" ] && ln -sf "$bn" "/staging/usr/lib/$MULTIARCH/$(basename "$lib")" || true;; \
               esac;; \
          esac; \
        done || true; \
    cp -a /etc/ld.so.cache /staging/etc/ 2>/dev/null || true; \
    cp -a /etc/ld.so.conf /etc/ld.so.conf.d /staging/etc/ 2>/dev/null || true; \
    chown -R 1000:1000 /staging/app

FROM gcr.io/distroless/python3-debian13@sha256:d8a7b1a5a8bacc87574b8e37fafaa834f87acfca20ee2cbeddda6f4c8fa4764d

COPY --from=staging /staging/ /

ENV PATH="/app/engine/.venv/bin:$PATH" \
    HOME=/app/engine \
    PYTHONUNBUFFERED=1 \
    STIRLING_ENGINE_WORKERS=4 \
    STIRLING_ENGINE_PORT=5001 \
    STIRLING_ENGINE_REQUIRE_AUTH=true

WORKDIR /app/engine/src
USER 1000:1000

EXPOSE 5001

HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD ["/app/engine/.venv/bin/python", "-c", "import os,sys,urllib.request; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:%s/health' % (os.environ.get('STIRLING_ENGINE_PORT') or '5001'), timeout=4).status==200 else 1)"]

ENTRYPOINT ["/app/engine/.venv/bin/python", "/app/engine/entrypoint.py"]
