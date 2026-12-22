import path from 'node:path';
import { fileURLToPath } from 'node:url';

import dotenv from 'dotenv';
import { defineConfig } from 'prisma/config';

import {
  LEVEL3_DEV_DATABASE_NAME,
  LEVEL3_TEST_DATABASE_NAME,
  parseSafeDbTarget,
} from './src/config/env.ts';

const serverDir = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(serverDir, '..', '.env'), quiet: true });

const OFFLINE_PRISMA_BUILD_URL =
  'postgresql://build_only:build_only@localhost:5432/ransora_devtrace_l3';

function resolveSafePrismaDatasourceUrl(): string {
  const isTestMode = process.env.NODE_ENV?.trim().toLowerCase() === 'test';
  const envVarName = isTestMode ? 'TEST_DATABASE_URL' : 'DATABASE_URL';
  const rawUrl = process.env[envVarName]?.trim();

  if (!rawUrl) {
    return OFFLINE_PRISMA_BUILD_URL;
  }

  const target = parseSafeDbTarget(rawUrl, envVarName);
  const isProduction = process.env.NODE_ENV?.trim().toLowerCase() === 'production';

  if (isTestMode && target.databaseName !== LEVEL3_TEST_DATABASE_NAME) {
    throw new Error(
      `Prisma TEST_DATABASE_URL must target "${LEVEL3_TEST_DATABASE_NAME}", received "${target.databaseName}".`,
    );
  }

  if (!isTestMode && !isProduction && target.databaseName !== LEVEL3_DEV_DATABASE_NAME) {
    throw new Error(
      `Prisma DATABASE_URL must target "${LEVEL3_DEV_DATABASE_NAME}" in non-production mode, received "${target.databaseName}".`,
    );
  }

  if (isProduction && target.databaseName.toLowerCase().endsWith('_test')) {
    throw new Error(
      `Prisma DATABASE_URL cannot target "*_test" database "${target.databaseName}" in production mode.`,
    );
  }

  return rawUrl;
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  datasource: {
    url: resolveSafePrismaDatasourceUrl(),
  },
});
