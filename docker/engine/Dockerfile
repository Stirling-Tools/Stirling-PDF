# syntax=docker/dockerfile:1.5

# uv resolves the venv here so its ~52MB binary stays out of the runtime image.
FROM python:3.13-slim-bookworm@sha256:f0fa218d5b06f9b9235024fa061cde2cb141f726de52134471053d2d9b5324a3 AS builder
COPY --from=ghcr.io/astral-sh/uv:0.13.7@sha256:96f40d3904aad8d0bd010539001d36c8e2188b981e1334471a90c4a1d93bb490 /uv /uvx /bin/
# A downloaded Python stays in the builder and leaves the venv dangling, so fail on a version mismatch.
ENV UV_PYTHON_DOWNLOADS=never

WORKDIR /app/engine
COPY engine/pyproject.toml engine/uv.lock ./
COPY scripts/patch_pydantic_tiktoken.py /tmp/patch_pydantic_tiktoken.py
COPY scripts/filter_genai_prices.py /tmp/filter_genai_prices.py
# Provider flavour group (engine = both SDKs, the default; engine-anthropic /
# engine-openai ship one provider SDK). A flavour image only serves its own
# provider: env/pushed model strings for the other provider fail fast at boot/push.
ARG ENGINE_GROUP=engine
RUN --mount=type=cache,target=/root/.cache/uv \
    set -eux; \
    uv sync --frozen --no-dev --no-install-project --group ${ENGINE_GROUP}; \
    apt-get update && apt-get install -y --no-install-recommends binutils && rm -rf /var/lib/apt/lists/*; \
    SP=/app/engine/.venv/lib/python3.13/site-packages; \
    /app/engine/.venv/bin/python /tmp/patch_pydantic_tiktoken.py; \
    /app/engine/.venv/bin/python /tmp/filter_genai_prices.py; \
    rm -rf "$SP/tiktoken" "$SP/tiktoken_ext" "$SP"/tiktoken-*.dist-info \
           "$SP/regex" "$SP"/regex-*.dist-info \
           "$SP/yaml" "$SP/_yaml" "$SP"/pyyaml-*.dist-info \
           "$SP/posthog/test"; \
    ln -sf /etc/ssl/certs/ca-certificates.crt "$SP/certifi/cacert.pem"; \
    find /app/engine/.venv -name '*.pyi' -type f -delete; \
    # dist-info dirs stay (unlike the OCR venv): httpx2/pydantic-ai call
    # importlib.metadata.version() at import time and die without them.
    find "$SP" -path '*.dist-info/RECORD' -type f -delete; \
    find /app/engine/.venv -type d -name __pycache__ -prune -exec rm -rf {} + ; \
    find /app/engine/.venv \( -name '*.so' -o -name '*.so.*' \) -type f -exec strip --strip-unneeded {} +

FROM python:3.13-slim-bookworm@sha256:f0fa218d5b06f9b9235024fa061cde2cb141f726de52134471053d2d9b5324a3 AS runtime

# Created before the COPYs so they land owned; a later chown -R duplicates the venv layer.
RUN set -eux; \
    apt-get update; \
    apt-get upgrade -y --no-install-recommends; \
    rm -rf /var/lib/apt/lists/*; \
    groupadd --system --gid 1000 stirling; \
    useradd --system --uid 1000 --gid 1000 --home /app/engine stirling; \
    mkdir -p /app/engine/data; \
    chown stirling:stirling /app/engine /app/engine/data; \
    rm -rf /usr/local/lib/python3.13/site-packages/pip \
           /usr/local/lib/python3.13/site-packages/pip-* \
           /usr/local/lib/python3.13/ensurepip \
           /usr/local/lib/python3.13/idlelib \
           /usr/local/lib/python3.13/tkinter \
           /usr/local/share/doc /usr/local/share/man; \
    # OS/venv hygiene parity with the base image: C headers ship only in the
    # builder,
    # debian copyrights + debconf caches, dpkg metadata trim, the openssl CLI
    # and engines-3 (libssl stays for the ssl module), perl, /usr/sbin sweep,
    # and the gconv keep-list (full set is 18.7 MB raw).
    GCONV_DIR=$(find /usr/lib -type d -name gconv 2>/dev/null | head -1); \
    if [ -n "$GCONV_DIR" ] && [ -d "$GCONV_DIR" ]; then \
      mkdir -p /tmp/gconv-keep; \
      for mod in UTF-8.so UTF-16.so UTF-32.so UTF-7.so \
                 ISO8859-1.so ISO8859-15.so ISO8859-2.so ISO8859-9.so \
                 UNICODE.so CP1252.so CP1251.so CP1250.so \
                 EUC-JP.so EUC-KR.so EUC-CN.so \
                 SJIS.so SHIFT_JISX0213.so EUC-JP-MS.so GB18030.so BIG5.so \
                 gconv-modules gconv-modules.d gconv-modules.cache; do \
        [ -e "$GCONV_DIR/$mod" ] && cp -a "$GCONV_DIR/$mod" /tmp/gconv-keep/ 2>/dev/null || true; \
      done; \
      rm -rf "$GCONV_DIR"/*; \
      cp -a /tmp/gconv-keep/* "$GCONV_DIR/" 2>/dev/null || true; \
      rm -rf /tmp/gconv-keep; \
    fi; \
    rm -rf /usr/local/include \
           /usr/share/doc/* \
           /var/cache/debconf/* \
           /var/lib/dpkg/info/*.list /var/lib/dpkg/info/*.md5sums \
           /var/lib/dpkg/info/*.conffiles /var/lib/dpkg/info/*.postinst \
           /var/lib/dpkg/info/*.preinst /var/lib/dpkg/info/*.prerm \
           /var/lib/dpkg/info/*.postrm /var/lib/dpkg/info/*.triggers \
           /var/lib/dpkg/info/*.shlibs /var/lib/dpkg/info/*.symbols \
           /var/lib/dpkg/info/*.templates \
           /usr/lib/*-linux-gnu/engines-3 /usr/lib/ssl/misc \
           /usr/lib/*-linux-gnu/perl-base /usr/share/perl /usr/share/perl5; \
    rm -f /usr/bin/openssl /usr/bin/perl /usr/bin/perl5* \
          /var/lib/dpkg/status-old /var/lib/dpkg/available; \
    find /usr/sbin -mindepth 1 -maxdepth 1 \( -type f -o -type l \) \
      ! -name ldconfig ! -name ldconfig.real ! -name useradd ! -name groupadd \
      ! -name userdel ! -name groupdel ! -name update-ca-certificates -delete; \
    true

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

# Squash: one layer carrying only the pruned runtime filesystem (the python
# base's pip/ensurepip/idlelib/tkinter/doc bytes never enter the final image).
FROM scratch
COPY --from=runtime / /
WORKDIR /app/engine/src
USER stirling
ENV PATH="/app/engine/.venv/bin:$PATH"
ENV PYTHONUNBUFFERED=1
ENV STIRLING_ENGINE_WORKERS=4
ENV STIRLING_ENGINE_PORT=5001
ENV STIRLING_ENGINE_REQUIRE_AUTH=true
EXPOSE 5001
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD ["python", "-c", "import os,sys,urllib.request; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:%s/health' % os.environ.get('STIRLING_ENGINE_PORT','5001'), timeout=4).status==200 else 1)"]
CMD ["sh", "-c", "exec uvicorn stirling.api.app:app --host 0.0.0.0 --port ${STIRLING_ENGINE_PORT:-5001} --workers ${STIRLING_ENGINE_WORKERS:-4}"]
