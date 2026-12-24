import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import type { ApiErrorResponse, UserPublic } from '@ransora/shared';
import {
  CLIENT_TO_SERVER_EVENTS,
  type ClientToServerEvents,
  type RealtimePingAckPayload,
  type RealtimeReadyPayload,
  SERVER_TO_CLIENT_EVENTS,
  type ServerToClientEvents,
} from '@ransora/shared';
import { io as createSocketClient, type Socket as ClientSocket } from 'socket.io-client';

import { createApp } from '../../server/src/app.ts';
import { EnvConfigurationError, loadServerEnv } from '../../server/src/config/env.ts';
import { createAppLogger } from '../../server/src/logging/logger.ts';
import { createSocketServer } from '../../server/src/realtime/socketServer.ts';
import { createAccessTokenService } from '../../server/src/security/jwt.ts';

type ServerEnv = ReturnType<typeof loadServerEnv>;

const PROD_ORIGIN = 'https://app.ransora.dev';
const PROD_ACCESS_SECRET = 'prod-static-test-access-secret-32b!';
const PROD_REFRESH_SECRET = 'prod-static-test-refresh-secret-32b';

function makeSmokeUser(): UserPublic {
  return {
    id: 42,
    name: 'Production Smoke User',
    email: 'smoke.user@ransora.dev',
    role: 'member',
    isActive: true,
    createdAt: '2026-12-23T00:00:00.000Z',
    updatedAt: '2026-12-23T00:00:00.000Z',
  };
}

function makeProductionEnv(serveClient: boolean): ServerEnv {
  return loadServerEnv({
    NODE_ENV: 'production',
    PORT: '5099',
    HOST: '127.0.0.1',
    DATABASE_URL: 'postgresql://user:pass@localhost:5432/ransora_managed_prod',
    JWT_ACCESS_SECRET: PROD_ACCESS_SECRET,
    JWT_ACCESS_EXPIRES_IN: '15m',
    JWT_REFRESH_SECRET: PROD_REFRESH_SECRET,
    JWT_REFRESH_EXPIRES_DAYS: '7',
    CORS_ORIGIN: PROD_ORIGIN,
    TRUST_PROXY: 'false',
    SERVE_CLIENT: serveClient ? 'true' : 'false',
    LOG_LEVEL: 'silent',
  });
}

function createTempClientDist(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ransora-l3-client-dist-'));
  fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'index.html'),
    '<!doctype html><html><head><title>Ransora DevTrace</title></head><body><div id="root">SPA</div><script type="module" src="/assets/app-abc123.js"></script></body></html>',
    'utf8',
  );
  fs.writeFileSync(
    path.join(dir, 'assets', 'app-abc123.js'),
    'console.log("ransora-prod-bundle");',
    'utf8',
  );
  fs.writeFileSync(path.join(dir, '.env'), 'SECRET_SHOULD_NOT_BE_SERVED=1\n', 'utf8');
  return dir;
}

void describe('Phase 6.2 Production Static Serving, SPA Fallback, /api Isolation & Socket.IO Coexistence', () => {
  void it('serves client/dist SPA routes, immutable assets, JSON /api 404s, Helmet CSP, and same-origin Socket.IO', async () => {
    const clientDistDir = createTempClientDist();
    const env = makeProductionEnv(true);
    const logger = createAppLogger({ level: 'silent' });
    const accessTokenService = createAccessTokenService({
      accessSecret: PROD_ACCESS_SECRET,
      expiresInSeconds: 900,
    });

    const authUser = makeSmokeUser();

    const app = createApp({
      env,
      logger,
      clientDistDir,
      checkDbHealth: () =>
        Promise.resolve({
          connected: true,
          latencyMs: 2,
          databaseName: 'ransora_managed_prod',
        }),
    });

    const httpServer = http.createServer(app);
    const socketServer = createSocketServer({
      httpServer,
      allowedOrigins: env.corsOrigins,
      logger,
      accessTokenService,
      userRepository: {
        findById: (userId: number) =>
          Promise.resolve(userId === authUser.id ? authUser : null),
      },
    });

    try {
      await new Promise<void>((resolve) => {
        httpServer.listen(0, '127.0.0.1', resolve);
      });

      const address = httpServer.address();
      assert.ok(address && typeof address !== 'string');
      const baseUrl = `http://127.0.0.1:${address.port}`;

      // 1. Root serves index.html with no-cache and Helmet CSP header
      const rootRes = await fetch(`${baseUrl}/`, { headers: { Accept: 'text/html' } });
      assert.equal(rootRes.status, 200);
      assert.match(rootRes.headers.get('content-type') ?? '', /text\/html/);
      assert.equal(rootRes.headers.get('cache-control'), 'no-cache');
      assert.ok(rootRes.headers.get('content-security-policy'));
      assert.match(await rootRes.text(), /<div id="root">SPA<\/div>/);

      // 2. SPA history routes (/login and /projects/example-id) serve index.html
      for (const spaPath of ['/login', '/projects/example-id']) {
        const spaRes = await fetch(`${baseUrl}${spaPath}`, {
          headers: { Accept: 'text/html' },
        });
        assert.equal(spaRes.status, 200);
        assert.match(spaRes.headers.get('content-type') ?? '', /text\/html/);
        assert.equal(spaRes.headers.get('cache-control'), 'no-cache');
        assert.match(await spaRes.text(), /<div id="root">SPA<\/div>/);
      }

      // 3. Versioned static assets receive immutable cache headers
      const assetRes = await fetch(`${baseUrl}/assets/app-abc123.js`);
      assert.equal(assetRes.status, 200);
      assert.match(assetRes.headers.get('content-type') ?? '', /javascript/);
      assert.equal(
        assetRes.headers.get('cache-control'),
        'public, max-age=31536000, immutable',
      );
      assert.match(await assetRes.text(), /ransora-prod-bundle/);

      // 4. Missing asset paths return 404 (not index.html)
      const missingAssetRes = await fetch(`${baseUrl}/assets/does-not-exist.js`);
      assert.equal(missingAssetRes.status, 404);
      assert.doesNotMatch(
        missingAssetRes.headers.get('content-type') ?? '',
        /text\/html/,
      );

      // 5. Dotfiles inside dist are never served and never fall through to SPA HTML
      const dotfileRes = await fetch(`${baseUrl}/.env`);
      assert.equal(dotfileRes.status, 404);
      assert.doesNotMatch(await dotfileRes.text(), /SECRET_SHOULD_NOT_BE_SERVED/);

      // 6. Real API health endpoint works cleanly
      const liveRes = await fetch(`${baseUrl}/api/health/live`);
      assert.equal(liveRes.status, 200);
      const liveBody = (await liveRes.json()) as {
        success: boolean;
        data: { status: string };
      };
      assert.equal(liveBody.success, true);
      assert.equal(liveBody.data.status, 'ok');

      // 7. Unknown /api/* endpoints return JSON 404, NEVER SPA HTML (even with Accept: text/html)
      const unknownApiRes = await fetch(`${baseUrl}/api/does-not-exist`, {
        headers: { Accept: 'text/html' },
      });
      assert.equal(unknownApiRes.status, 404);
      assert.match(unknownApiRes.headers.get('content-type') ?? '', /application\/json/);
      const unknownApiBody = (await unknownApiRes.json()) as ApiErrorResponse;
      assert.equal(unknownApiBody.success, false);
      assert.equal(unknownApiBody.error.code, 'NOT_FOUND');

      // 8. Authenticated Socket.IO WebSocket connection works on the exact same production HTTP server
      const issuedToken = accessTokenService.signAccessToken({
        userId: authUser.id,
        role: authUser.role,
      });
      const socket: ClientSocket<ServerToClientEvents, ClientToServerEvents> =
        createSocketClient(baseUrl, {
          transports: ['websocket'],
          forceNew: true,
          reconnection: false,
          timeout: 4_000,
          auth: { token: issuedToken.token },
          extraHeaders: { origin: PROD_ORIGIN },
        });

      try {
        const readyPayload = await new Promise<RealtimeReadyPayload>(
          (resolve, reject) => {
            const timer = setTimeout(() => {
              reject(
                new Error(
                  'Timed out waiting for production Socket.IO realtime:ready event.',
                ),
              );
            }, 4_000);

            socket.once(
              SERVER_TO_CLIENT_EVENTS.READY,
              (payload: RealtimeReadyPayload) => {
                clearTimeout(timer);
                resolve(payload);
              },
            );
            socket.once('connect_error', (err) => {
              clearTimeout(timer);
              reject(err);
            });
          },
        );

        assert.equal(readyPayload.user.id, authUser.id);
        assert.equal(readyPayload.room, `user:${authUser.id}`);

        const pingAck = await new Promise<RealtimePingAckPayload>((resolve, reject) => {
          socket.emit(
            CLIENT_TO_SERVER_EVENTS.PING,
            { clientTime: '2026-12-23T00:00:00.000Z' },
            (ack) => {
              if (!ack.ok) {
                reject(new Error('Expected ping acknowledgement to succeed.'));
                return;
              }
              resolve(ack);
            },
          );
        });

        assert.equal(pingAck.ok, true);
        assert.equal(pingAck.userId, authUser.id);
        assert.ok(pingAck.serverTime);

        // /socket.io HTTP polling endpoint never falls through to SPA HTML
        const socketPollingRes = await fetch(
          `${baseUrl}/socket.io/?EIO=4&transport=polling`,
          { headers: { Accept: 'text/html' } },
        );
        assert.doesNotMatch(
          socketPollingRes.headers.get('content-type') ?? '',
          /text\/html/,
        );
      } finally {
        socket.disconnect();
      }
    } finally {
      await socketServer.close();
      if (httpServer.listening) {
        await new Promise<void>((resolve) => {
          httpServer.close(() => resolve());
        });
      }
      fs.rmSync(clientDistDir, { recursive: true, force: true });
    }
  });

  void it('fails fast when SERVE_CLIENT=true but compiled index.html is missing, and returns JSON 404 when SERVE_CLIENT=false', async () => {
    const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ransora-l3-empty-dist-'));

    try {
      assert.throws(
        () =>
          createApp({
            env: makeProductionEnv(true),
            logger: createAppLogger({ level: 'silent' }),
            clientDistDir: emptyDir,
          }),
        EnvConfigurationError,
      );
    } finally {
      fs.rmSync(emptyDir, { recursive: true, force: true });
    }

    const appNoClient = createApp({
      env: makeProductionEnv(false),
      logger: createAppLogger({ level: 'silent' }),
    });
    const server = http.createServer(appNoClient);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    try {
      const addr = server.address();
      assert.ok(addr && typeof addr !== 'string');
      const res = await fetch(`http://127.0.0.1:${addr.port}/login`);
      assert.equal(res.status, 404);
      const body = (await res.json()) as ApiErrorResponse;
      assert.equal(body.success, false);
      assert.equal(body.error.code, 'NOT_FOUND');
    } finally {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    }
  });
});
