import pino, { type DestinationStream, type LevelWithSilent, type Logger } from 'pino';

export type AppLogger = Logger;

/**
 * Redaction paths ensuring HTTP authorization headers, refresh cookies,
 * passwords, JWTs, refresh tokens, and DB secrets never appear in Pino logs.
 */
export const LOG_REDACT_PATHS: readonly string[] = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  'headers.authorization',
  'headers.cookie',
  'authorization',
  'cookie',
  'password',
  'currentPassword',
  'newPassword',
  'passwordHash',
  'password_hash',
  'accessToken',
  'refreshToken',
  'refresh_token',
  'tokenHash',
  'token_hash',
  'token',
  'secret',
  'databaseUrl',
  'DATABASE_URL',
  'TEST_DATABASE_URL',
  'JWT_ACCESS_SECRET',
  'JWT_REFRESH_SECRET',
  '*.authorization',
  '*.cookie',
  '*.password',
  '*.currentPassword',
  '*.newPassword',
  '*.passwordHash',
  '*.password_hash',
  '*.accessToken',
  '*.refreshToken',
  '*.refresh_token',
  '*.tokenHash',
  '*.token_hash',
  '*.secret',
];

export interface CreateLoggerOptions {
  readonly level?: LevelWithSilent;
  readonly stream?: DestinationStream;
  readonly service?: string;
}

function resolveDefaultLogLevel(): LevelWithSilent {
  const configured = process.env.LOG_LEVEL?.trim().toLowerCase();
  if (
    configured === 'fatal' ||
    configured === 'error' ||
    configured === 'warn' ||
    configured === 'info' ||
    configured === 'debug' ||
    configured === 'trace' ||
    configured === 'silent'
  ) {
    return configured;
  }

  return process.env.NODE_ENV?.trim().toLowerCase() === 'test' ? 'silent' : 'info';
}

/**
 * Creates a structured JSON Pino logger with mandatory secret/header redaction.
 *
 * Note: Standard Pino operational logs are structured JSON output; cryptographic
 * immutability / tamper resistance requires external append-only log shipping
 * in deployment infrastructure.
 */
export function createAppLogger(options: CreateLoggerOptions = {}): AppLogger {
  const level = options.level ?? resolveDefaultLogLevel();
  const baseOptions: pino.LoggerOptions = {
    level,
    base: {
      service: options.service ?? 'ransora-devtrace-api',
    },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: [...LOG_REDACT_PATHS],
      censor: '[REDACTED]',
    },
  };

  return options.stream ? pino(baseOptions, options.stream) : pino(baseOptions);
}
