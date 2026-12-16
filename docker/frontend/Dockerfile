# check=skip=SecretsUsedInArgOrEnv
# Supabase publishable ARG is client-safe by design, not a real secret.

# Stage 1: build
FROM node:25-alpine@sha256:e80397b81fa93888b5f855e8bef37d9b18d3c5eb38b8731fc23d6d878647340f AS build

WORKDIR /app

COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci

COPY frontend .

# Defaults match prior behaviour. Supabase values are client-publishable build args.
ARG STIRLING_FLAVOR=proprietary
ARG VITE_BUILD_MODE=production
# Include the processor (admin portal) route/chunk; false drops /processor and
# the processor's settings sections from the built app.
ARG VITE_INCLUDE_PORTAL=true
ARG VITE_SUPABASE_URL=""
# pragma: allowlist secret
ARG VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY=""

# Build vite from editor/, output lands in dist/.
RUN set -eu; \
    export UV_THREADPOOL_SIZE="${UV_THREADPOOL_SIZE:-16}"; \
    export STIRLING_FLAVOR="${STIRLING_FLAVOR}"; \
    if [ -n "${VITE_SUPABASE_URL}" ]; then export VITE_SUPABASE_URL="${VITE_SUPABASE_URL}"; fi; \
    if [ -n "${VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY}" ]; then export VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY="${VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY}"; fi; \
    npx vite build editor --mode "${VITE_BUILD_MODE}"

# Stage 2: nginx. Upstream nginx:alpine itself installs five dynamic modules
# (acme/geoip/image-filter/njs/xslt, each with a -debug twin) plus curl -- none
# are load_module'd by our config (verified: no directives in nginx.conf).
# Prune them along with unused base tooling (apk, OpenSSL engine modules,
# default entrypoint, config files and html) that our config never references.
FROM nginx:alpine@sha256:b0f7830b6bfaa1258f45d94c240ab668ced1b3651c8a222aefe6683447c7bf55

RUN apk del --no-cache nginx-module-acme nginx-module-geoip nginx-module-image-filter \
      nginx-module-njs nginx-module-xslt curl 2>/dev/null || true; \
    apk autoremove --no-cache 2>/dev/null || true; \
    rm -rf /usr/lib/nginx/modules /usr/sbin/nginx-debug /usr/bin/curl \
           /usr/bin/njs /etc/nginx/conf.d/default.conf /etc/nginx/nginx.conf \
           /sbin/apk /lib/apk /etc/apk /usr/share/apk /var/cache/apk /usr/lib/libapk.so.* \
           /usr/bin/envsubst /usr/lib/libintl.so.* \
           /usr/lib/engines-3 /usr/lib/ossl-modules \
           /usr/bin/c_rehash /usr/bin/scanelf /usr/bin/ssl_client \
           /usr/sbin/update-ca-certificates \
           /docker-entrypoint.sh /docker-entrypoint.d \
           /etc/nginx/modules /etc/nginx/fastcgi.conf /etc/nginx/fastcgi_params \
           /etc/nginx/scgi_params /etc/nginx/uwsgi_params \
           /usr/share/nginx/html; \
    find /usr -name '*debug*.so' -delete 2>/dev/null || true

COPY --from=build /app/dist /usr/share/nginx/html
COPY docker/frontend/nginx.conf /etc/nginx/nginx.conf
COPY docker/frontend/entrypoint.sh /entrypoint.sh

RUN chmod +x /entrypoint.sh

EXPOSE 80

ENV VITE_API_BASE_URL=http://backend:8080

ENTRYPOINT ["/entrypoint.sh"]
