import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';

import { PrismaClient } from '../generated/prisma/client.ts';
import { closePool, getPool, type Queryable } from './db.ts';
import type { ServerEnvConfig } from './env.ts';

let sharedPrismaClient: PrismaClient | null = null;
let sharedPrismaPool: pg.Pool | null = null;

/**
 * Wraps an existing pg.Pool in a PrismaClient using the Prisma 7
 * `@prisma/adapter-pg` driver adapter. Setting `disposeExternalPool: false` keeps
 * connection-pool lifecycle ownership centralized inside `server/src/config/db.ts`.
 */
export function createPrismaClientFromPool(pool: pg.Pool): PrismaClient {
  const adapter = new PrismaPg(pool, { disposeExternalPool: false });
  return new PrismaClient({ adapter });
}

type QueryInput = string | { text: string; values?: unknown[] };

function runDelegatedQuery(
  delegate: Queryable,
  configOrText: QueryInput,
  values?: unknown[],
): Promise<pg.QueryResult> {
  if (typeof configOrText === 'string') {
    return delegate.query(configOrText, values);
  }
  return delegate.query(configOrText.text, configOrText.values);
}

/**
 * Genuine `pg.Pool` subclass (`PrismaPg` detects pools via `instanceof pg.Pool`)
 * that forwards every query to an injected `Queryable` and opens no real socket.
 * Lets unit tests inject mock/failing queryables while exercising the real Prisma
 * client pipeline. Uses erasable TypeScript syntax compatible with Node 22 native execution.
 */
class QueryablePoolShim extends pg.Pool {
  private readonly delegate: Queryable;

  public constructor(delegate: Queryable) {
    super({ max: 1 });
    this.delegate = delegate;
  }

  public override query(...args: unknown[]): never {
    const [configOrText, values] = args as [QueryInput, unknown[] | undefined];
    return runDelegatedQuery(this.delegate, configOrText, values) as never;
  }

  public override connect(...args: unknown[]): never {
    void args;
    const delegate = this.delegate;
    const client = {
      query: (configOrText: QueryInput, values?: unknown[]) =>
        runDelegatedQuery(delegate, configOrText, values),
      release: () => undefined,
    };
    return Promise.resolve(client) as never;
  }

  public override end(...args: unknown[]): never {
    void args;
    return Promise.resolve() as never;
  }
}

/**
 * Builds a `PrismaClient` for any `Queryable` (wrapping real `pg.Pool` directly or
 * adapting lightweight test queryables through `QueryablePoolShim`).
 */
export function createPrismaClientFromQueryable(queryable: Queryable): PrismaClient {
  if (queryable instanceof pg.Pool) {
    return createPrismaClientFromPool(queryable);
  }
  return createPrismaClientFromPool(new QueryablePoolShim(queryable));
}

/**
 * Returns the managed per-process `PrismaClient` singleton bound to the active
 * `pg.Pool` from `config/db.ts`. Automatically rebuilds if `closePool()` created a
 * fresh pool (for example, between isolated test runs).
 */
export function getPrismaClient(envConfig?: ServerEnvConfig): PrismaClient {
  const activePool = getPool(envConfig);
  if (sharedPrismaClient && sharedPrismaPool === activePool) {
    return sharedPrismaClient;
  }

  sharedPrismaPool = activePool;
  sharedPrismaClient = createPrismaClientFromPool(activePool);
  return sharedPrismaClient;
}

/**
 * Gracefully disconnects the cached `PrismaClient` singleton without prematurely
 * closing the externally owned `pg.Pool`.
 */
export async function closePrismaClient(): Promise<void> {
  if (!sharedPrismaClient) {
    return;
  }

  const clientToClose = sharedPrismaClient;
  sharedPrismaClient = null;
  sharedPrismaPool = null;
  await clientToClose.$disconnect();
}

/**
 * Graceful database shutdown ordering: disconnect Prisma first, then drain pg.Pool.
 */
export async function shutdownDatabase(): Promise<void> {
  await closePrismaClient();
  await closePool();
}
