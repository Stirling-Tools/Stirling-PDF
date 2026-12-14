# check=skip=SecretsUsedInArgOrEnv
# Supabase publishable ARG is client-safe by design, not a real secret.

# Stage 1: build
FROM node:25-alpine@sha256:e80397b81fa93888b5f855e8bef37d9b18d3c5eb38b8731fc23d6d878647340f AS build

WORKDIR /app

COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci

COPY frontend .

# vite.config.ts static-copies fonts from ../app/core/.../static/fonts (the jar's
# font set); stage them where the relative path resolves from the frontend root.
COPY app/core/src/main/resources/static/fonts /app/core/src/main/resources/static/fonts

# Defaults match prior behaviour. Supabase values are client-publishable build args.
ARG STIRLING_FLAVOR=proprietary
ARG VITE_BUILD_MODE=production
# Include the processor (admin portal) route/chunk; false drops /processor and
# the processor's settings sections from the built app.
ARG VITE_INCLUDE_PORTAL=true
ARG VITE_SUPABASE_URL=""
# pragma: allowlist secret
ARG VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY=""

# Build vite from the frontend root, output lands in dist/.
# The KEEP_CMAPS tier below mirrors the copyFrontendAssets keep-list in
# app/core/build.gradle; keep both in sync.
# OG images + prerendered per-route HTML serve only link crawlers on a public
# origin (mirrors copyFrontendAssets in app/core/build.gradle; hosted SEO runs
# on Cloudflare Pages, not this image). Hosted builds pass INCLUDE_OG_ASSETS=true.
ARG INCLUDE_OG_ASSETS=false
RUN set -eu; \
    export UV_THREADPOOL_SIZE="${UV_THREADPOOL_SIZE:-16}"; \
    export STIRLING_FLAVOR="${STIRLING_FLAVOR}"; \
    if [ -n "${VITE_SUPABASE_URL}" ]; then export VITE_SUPABASE_URL="${VITE_SUPABASE_URL}"; fi; \
    if [ -n "${VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY}" ]; then export VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY="${VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY}"; fi; \
    npx vite build --mode "${VITE_BUILD_MODE}" && \
    find dist \( -name '*.br' -o -name '*.gz' \) -delete && \
    rm -rf dist/locales/bo-CN dist/fonts && \
    find dist -name '*.woff' -delete && \
    KEEP_CMAPS=" UniCNS-UCS2-H.bcmap UniCNS-UCS2-V.bcmap UniCNS-UTF16-H.bcmap UniCNS-UTF16-V.bcmap UniCNS-UTF8-H.bcmap UniCNS-UTF8-V.bcmap UniGB-UCS2-H.bcmap UniGB-UCS2-V.bcmap UniGB-UTF16-H.bcmap UniGB-UTF16-V.bcmap UniGB-UTF8-H.bcmap UniGB-UTF8-V.bcmap UniJIS-UCS2-H.bcmap UniJIS-UCS2-V.bcmap UniJIS-UCS2-HW-H.bcmap UniJIS-UCS2-HW-V.bcmap UniJIS-UTF16-H.bcmap UniJIS-UTF16-V.bcmap UniJIS-UTF8-H.bcmap UniJIS-UTF8-V.bcmap UniKS-UCS2-H.bcmap UniKS-UCS2-V.bcmap UniKS-UTF16-H.bcmap UniKS-UTF16-V.bcmap UniKS-UTF8-H.bcmap UniKS-UTF8-V.bcmap Adobe-CNS1-UCS2.bcmap Adobe-GB1-UCS2.bcmap Adobe-Japan1-UCS2.bcmap Adobe-Korea1-UCS2.bcmap GBK-EUC-H.bcmap GBK-EUC-V.bcmap "; \
    for f in dist/pdfjs/cmaps/*.bcmap; do case "$KEEP_CMAPS" in *" $(basename "$f") "*) ;; *) rm "$f";; esac; done && \
    rm -f dist/mockServiceWorker.js dist/og-metadata.json dist/og-metadata.saas.json dist/stats.json && \
    if [ "${INCLUDE_OG_ASSETS}" != "true" ]; then \
      rm -rf dist/og_images && \
      find dist -name '*.html' ! -name 'index.html' ! -name 'msal-redirect.html' -delete; \
    fi

# Stage 2: nginx. Upstream nginx:alpine itself installs five dynamic modules
# (acme/geoip/image-filter/njs/xslt, each with a -debug twin) plus curl -- none
# are load_module'd by our config (verified: no directives in nginx.conf).
# Prune them (with their dependency chain: libgd/libavif/libaom/libGeoIP/
# libxml2/libxslt/libedit/curl libs) in a throwaway stage and squash, so the
# ~19 MB compressed module layer never enters the final image.
FROM nginx:alpine@sha256:b0f7830b6bfaa1258f45d94c240ab668ced1b3651c8a222aefe6683447c7bf55 AS nginx-pruned
RUN apk del --no-cache nginx-module-acme nginx-module-geoip nginx-module-image-filter \
      nginx-module-njs nginx-module-xslt curl 2>/dev/null || true; \
    apk autoremove --no-cache 2>/dev/null || true; \
    rm -rf /usr/lib/nginx/modules /usr/sbin/nginx-debug /usr/bin/curl \
           /usr/bin/njs /etc/nginx/conf.d/default.conf; \
    find /usr -name '*debug*.so' -delete 2>/dev/null || true

FROM scratch
COPY --from=nginx-pruned / /

COPY --from=build /app/dist /usr/share/nginx/html
COPY docker/frontend/nginx.conf /etc/nginx/nginx.conf
COPY docker/frontend/entrypoint.sh /entrypoint.sh

RUN chmod +x /entrypoint.sh

EXPOSE 80

ENV VITE_API_BASE_URL=http://backend:8080

ENTRYPOINT ["/entrypoint.sh"]
