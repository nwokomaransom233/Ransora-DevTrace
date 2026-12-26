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
    # npm 10 traverses @prisma/client -> prisma -> @prisma/studio-core peer edges before omitting
    # devOptional packages; remove the 3 leaked React peer packages whose flag was cleared by @ransora/client.
    && rm -rf /app/node_modules/react /app/node_modules/react-dom /app/node_modules/scheduler \
    && find /app/node_modules -maxdepth 1 -type d -empty -name '@*' -delete \
    && npm cache clean --force

COPY --from=builder /app/shared/dist ./shared/dist
COPY --from=builder /app/server/dist ./server/dist
COPY --from=builder /app/server/db/migrations ./server/db/migrations
COPY --from=builder /app/client/dist ./client/dist

# Fail-fast build-time assertions verifying minimized runtime contents and resolvability
RUN set -eu; \
    fail=0; \
    assert_absent() { if [ -e "$1" ]; then echo "FAIL: expected absent: $1" >&2; fail=1; else echo "OK: absent $1"; fi; }; \
    assert_file() { if [ ! -f "$1" ]; then echo "FAIL: missing file: $1" >&2; fail=1; else echo "OK: file $1"; fi; }; \
    assert_dir() { if [ ! -d "$1" ]; then echo "FAIL: missing dir: $1" >&2; fail=1; else echo "OK: dir $1"; fi; }; \
    assert_absent /app/node_modules/prisma; \
    assert_absent /app/node_modules/@prisma/config; \
    assert_absent /app/node_modules/effect; \
    assert_absent /app/node_modules/mysql2; \
    assert_absent /app/node_modules/react; \
    assert_absent /app/node_modules/react-dom; \
    assert_absent /app/node_modules/scheduler; \
    assert_absent /app/node_modules/socket.io-client; \
    assert_absent /app/node_modules/typescript; \
    assert_file /app/tsconfig.base.json; \
    assert_file /app/server/dist/src/server.js; \
    assert_file /app/server/dist/db/migrate.js; \
    assert_file /app/server/dist/src/generated/prisma/client.js; \
    assert_dir /app/server/dist/src/generated/prisma/internal; \
    assert_dir /app/server/dist/src/generated/prisma/models; \
    assert_file /app/node_modules/@prisma/client/runtime/query_compiler_fast_bg.postgresql.mjs; \
    assert_file /app/node_modules/@prisma/client/runtime/query_compiler_fast_bg.postgresql.wasm-base64.mjs; \
    assert_file /app/server/db/migrations/001_create_users.sql; \
    assert_file /app/server/db/migrations/002_create_refresh_tokens.sql; \
    assert_file /app/server/db/migrations/003_create_projects_and_members.sql; \
    assert_file /app/server/db/migrations/004_create_tasks.sql; \
    assert_file /app/server/db/migrations/005_create_notifications.sql; \
    assert_file /app/server/db/migrations/006_add_super_admin_role.sql; \
    assert_file /app/client/dist/index.html; \
    if (cd /app/server && node --input-type=module -e "for (const pkg of ['@prisma/client', '@prisma/client/runtime/client', '@prisma/adapter-pg', 'pg', 'express', 'socket.io', 'compression', 'express-rate-limit', '@ransora/shared']) { import.meta.resolve(pkg); }"); then \
      echo "OK: ESM import.meta.resolve passed"; \
    else \
      echo "FAIL: ESM import.meta.resolve failed" >&2; fail=1; \
    fi; \
    exit "$fail"

USER node

EXPOSE 5000

STOPSIGNAL SIGTERM

HEALTHCHECK --interval=30s --timeout=8s --start-period=20s --retries=3 \
  CMD ["node", "-e", "const port = process.env.PORT || '5000'; fetch('http://127.0.0.1:' + port + '/api/health/ready').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1));"]

CMD ["node", "server/dist/src/server.js"]
