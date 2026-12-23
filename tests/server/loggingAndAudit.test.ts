import assert from 'node:assert/strict';
import http from 'node:http';
import { Writable } from 'node:stream';
import { describe, it } from 'node:test';

import express from 'express';

import {
  createAuditLogger,
  extractRequestAuditContext,
} from '../../server/src/logging/auditLogger.ts';
import { createAppLogger } from '../../server/src/logging/logger.ts';
import { createRequestLoggerMiddleware } from '../../server/src/middleware/requestLogger.ts';

function createMemoryLogSink(): {
  stream: Writable;
  getRawOutput: () => string;
  getLines: () => Array<Record<string, unknown>>;
} {
  const chunks: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer | string, _encoding, callback) {
      chunks.push(typeof chunk === 'string' ? chunk : chunk.toString('utf8'));
      callback();
    },
  });

  return {
    stream,
    getRawOutput: () => chunks.join(''),
    getLines: () =>
      chunks
        .join('')
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
        .map((line) => JSON.parse(line) as Record<string, unknown>),
  };
}

void describe('P3.3 Logging — Pino Redaction, Correlation IDs & Structured Admin Audit Events', () => {
  void it('redacts credentials, authorization headers, cookies, passwords, and tokens from Pino logs', () => {
    const sink = createMemoryLogSink();
    const logger = createAppLogger({ level: 'info', stream: sink.stream });

    const secretBearer = 'Bearer eyJhbGciOiJIUzI1NiJ9.superSecretJwtPayload.sig';
    const secretCookie = 'ransora_rt=top-secret-refresh-token-value';
    const secretPassword = 'UltraSecretPassword!99';
    const secretDb = 'postgresql://admin:dbSecret123@localhost:5432/ransora_devtrace_l3';

    logger.info(
      {
        req: {
          headers: {
            authorization: secretBearer,
            cookie: secretCookie,
          },
        },
        res: {
          headers: {
            'set-cookie': secretCookie,
          },
        },
        password: secretPassword,
        currentPassword: secretPassword,
        newPassword: secretPassword,
        passwordHash: 'scrypt$16384$8$1$salt$digest',
        accessToken: 'raw-access-jwt',
        refreshToken: 'raw-refresh-token-xyz',
        tokenHash: 'a'.repeat(64),
        databaseUrl: secretDb,
      },
      'Sensitive log boundary check',
    );

    const output = sink.getRawOutput();
    assert.equal(output.includes(secretBearer), false);
    assert.equal(output.includes(secretCookie), false);
    assert.equal(output.includes(secretPassword), false);
    assert.equal(output.includes('raw-access-jwt'), false);
    assert.equal(output.includes('raw-refresh-token-xyz'), false);
    assert.equal(output.includes('a'.repeat(64)), false);
    assert.equal(output.includes('dbSecret123'), false);
    assert.match(output, /\[REDACTED\]/);
  });

  void it('attaches X-Request-Id correlation IDs and strips Authorization/Cookie headers in requestLogger', async () => {
    const sink = createMemoryLogSink();
    const logger = createAppLogger({ level: 'info', stream: sink.stream });

    const app = express();
    app.use(createRequestLoggerMiddleware(logger));
    app.get('/ping', (req, res) => {
      const ctx = extractRequestAuditContext(req);
      res.status(200).json({ requestId: ctx.requestId });
    });

    const server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    const addr = server.address();
    assert.ok(addr && typeof addr !== 'string');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const res1 = await fetch(`${baseUrl}/ping`, {
        headers: {
          'X-Request-Id': 'req-corr-123456',
          Authorization: 'Bearer do-not-log-this-jwt',
          Cookie: 'ransora_rt=do-not-log-this-cookie',
        },
      });
      assert.equal(res1.status, 200);
      assert.equal(res1.headers.get('x-request-id'), 'req-corr-123456');
      const body1 = (await res1.json()) as { requestId: string };
      assert.equal(body1.requestId, 'req-corr-123456');

      // Unsafe/invalid request ID is rejected and replaced by a fresh UUID
      const res2 = await fetch(`${baseUrl}/ping`, {
        headers: {
          'X-Request-Id': 'bad id with spaces / <script>',
        },
      });
      assert.equal(res2.status, 200);
      const generatedId = res2.headers.get('x-request-id') ?? '';
      assert.match(generatedId, /^[0-9a-f-]{36}$/);

      const rawLogs = sink.getRawOutput();
      assert.equal(rawLogs.includes('do-not-log-this-jwt'), false);
      assert.equal(rawLogs.includes('do-not-log-this-cookie'), false);
      assert.match(rawLogs, /req-corr-123456/);
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });

  void it('emits structured DATABASE.md §9.3 admin audit records while scrubbing any sensitive fields', () => {
    const sink = createMemoryLogSink();
    const logger = createAppLogger({ level: 'info', stream: sink.stream });
    const auditLogger = createAuditLogger(logger);

    const record = auditLogger.logAdminEvent({
      event: 'admin.user.updated',
      actorAdminId: 1,
      actorEmail: 'admin@example.com',
      targetType: 'user',
      targetId: 7,
      previousValues: { role: 'member', isActive: true, passwordHash: 'scrypt$secret' },
      newValues: { role: 'admin', isActive: false, refreshToken: 'raw-token-leak' },
      outcome: 'allowed',
      requestId: 'req-audit-999',
      ipAddress: '127.0.0.1',
      userAgent: 'AuditTest/1.0',
    });

    assert.equal(record.audit, true);
    assert.equal(record.actorAdminId, 1);
    assert.equal(record.outcome, 'allowed');

    const raw = sink.getRawOutput();
    assert.equal(raw.includes('scrypt$secret'), false);
    assert.equal(raw.includes('raw-token-leak'), false);

    const parsed = sink.getLines()[0];
    assert.ok(parsed);
    assert.equal(parsed.audit, true);
    assert.equal(parsed.event, 'admin.user.updated');
    assert.equal(parsed.requestId, 'req-audit-999');
    assert.deepEqual(parsed.previousValues, {
      role: 'member',
      isActive: true,
      passwordHash: '[REDACTED]',
    });
    assert.deepEqual(parsed.newValues, {
      role: 'admin',
      isActive: false,
      refreshToken: '[REDACTED]',
    });
  });
});
