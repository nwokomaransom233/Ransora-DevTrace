# syntax=docker/dockerfile:1

FROM node:22-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json ./
COPY shared/package.json ./shared/
COPY server/package.json ./server/
COPY client/package.json ./client/

RUN npm ci

COPY shared ./shared
COPY server ./server
COPY client ./client

RUN npm run prisma:generate && npm run build
RUN find shared/dist server/dist client/dist -name '*.map' -type f -delete


FROM node:22-alpine AS runtime

WORKDIR /app

ENV NODE_ENV=production \
    PORT=5000 \
    HOST=0.0.0.0 \
    SERVE_CLIENT=true

COPY package.json package-lock.json tsconfig.base.json ./
COPY shared/package.json ./shared/
COPY server/package.json ./server/
COPY client/package.json ./client/

RUN npm ci --omit=dev --omit=optional --omit=peer \
      --workspace=@ransora/shared \
      --workspace=@ransora/server \
      --include-workspace-root=false \
      --ignore-scripts \
    && npm cache clean --force

COPY --from=builder /app/shared/dist ./shared/dist
COPY --from=builder /app/server/dist ./server/dist
COPY --from=builder /app/server/db/migrations ./server/db/migrations
COPY --from=builder /app/client/dist ./client/dist

# Fail-fast build-time assertions verifying minimized runtime contents and resolvability
RUN set -eu \
    && test ! -e /app/node_modules/prisma \
    && test ! -e /app/node_modules/@prisma/config \
    && test ! -e /app/node_modules/effect \
    && test ! -e /app/node_modules/mysql2 \
    && test ! -e /app/node_modules/react \
    && test ! -e /app/node_modules/socket.io-client \
    && test ! -e /app/node_modules/typescript \
    && test -f /app/tsconfig.base.json \
    && test -f /app/server/dist/src/server.js \
    && test -f /app/server/dist/db/migrate.js \
    && test -f /app/server/dist/src/generated/prisma/client.js \
    && test -d /app/server/dist/src/generated/prisma/internal \
    && test -d /app/server/dist/src/generated/prisma/models \
    && test -f /app/node_modules/@prisma/client/runtime/query_compiler_fast_bg.postgresql.mjs \
    && test -f /app/node_modules/@prisma/client/runtime/query_compiler_fast_bg.postgresql.wasm-base64.mjs \
    && test -f /app/server/db/migrations/001_create_users.sql \
    && test -f /app/server/db/migrations/002_create_refresh_tokens.sql \
    && test -f /app/server/db/migrations/003_create_projects_and_members.sql \
    && test -f /app/server/db/migrations/004_create_tasks.sql \
    && test -f /app/server/db/migrations/005_create_notifications.sql \
    && test -f /app/server/db/migrations/006_add_super_admin_role.sql \
    && test -f /app/client/dist/index.html \
    && (cd /app/server && node --input-type=module -e "for (const pkg of ['@prisma/client', '@prisma/client/runtime/client', '@prisma/adapter-pg', 'pg', 'express', 'socket.io', 'compression', 'express-rate-limit', '@ransora/shared']) { import.meta.resolve(pkg); }")

USER node

EXPOSE 5000

STOPSIGNAL SIGTERM

HEALTHCHECK --interval=30s --timeout=8s --start-period=20s --retries=3 \
  CMD ["node", "-e", "const port = process.env.PORT || '5000'; fetch('http://127.0.0.1:' + port + '/api/health/ready').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1));"]

CMD ["node", "server/dist/src/server.js"]
