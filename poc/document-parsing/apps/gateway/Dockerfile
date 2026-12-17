# Gateway image: fast-parser + web app + gateway. Build context is the poc root:
#   docker build -f apps/gateway/Dockerfile -t docparse-gateway .
FROM node:22-bookworm-slim AS build
WORKDIR /app

COPY package.json package-lock.json* ./
COPY packages/fast-parser/package.json packages/fast-parser/
COPY apps/web/package.json apps/web/
COPY apps/gateway/package.json apps/gateway/
RUN npm install --ignore-scripts --no-audit --no-fund \
      -w packages/fast-parser -w apps/web -w apps/gateway --include-workspace-root

COPY spec spec
COPY packages/fast-parser packages/fast-parser
COPY apps/web apps/web
COPY apps/gateway apps/gateway
RUN npm run build -w packages/fast-parser \
 && npm run build -w apps/web \
 && npm run build -w apps/gateway \
 && npm prune --omit=dev --ignore-scripts -w packages/fast-parser -w apps/gateway

FROM node:22-bookworm-slim
ENV NODE_ENV=production \
    PORT=8600 \
    HOST=0.0.0.0 \
    ENGINE_URL=http://engine:8601 \
    SAMPLES_DIR=/app/samples \
    WEB_DIST=/app/apps/web/dist
WORKDIR /app

COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/packages/fast-parser/package.json packages/fast-parser/
COPY --from=build /app/packages/fast-parser/dist packages/fast-parser/dist
COPY --from=build /app/apps/gateway/package.json apps/gateway/
COPY --from=build /app/apps/gateway/dist apps/gateway/dist
COPY --from=build /app/apps/web/dist apps/web/dist
COPY samples samples

USER node
EXPOSE 8600
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8600)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/gateway/dist/server.js"]
