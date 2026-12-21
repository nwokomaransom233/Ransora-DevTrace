import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';

import { PrismaClient } from '../generated/prisma/client.ts';
import { getPool, type Queryable } from './db.ts';

let sharedPrismaClient: PrismaClient | null = null;
let sharedPrismaPool: pg.Pool | null = null;

/**
 * Wraps an existing pg.Pool in a PrismaClient using the Prisma 7
 * @prisma/adapter-pg driver adapter. `disposeExternalPool: false` keeps pool
 * lifecycle ownership centralized inside server/src/config/db.ts.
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
 * A genuine pg.Pool subclass (PrismaPg detects pools via `instanceof pg.Pool`)
 * that forwards every query to an injected Queryable and never opens a socket.
 * Lets tests inject failing/mock Queryables while still exercising the full
 * Prisma repository pipeline. Uses only erasable TypeScript syntax so Node 22's
 * native .ts execution can load it.
 */
class QueryablePoolShim extends pg.Pool {
  private delegate: Queryable;

  public constructor(delegate: Queryable) {
    super({ max: 1 });
    this.delegate = delegate;
  }

  // pg.Pool.query has many overloads; Prisma's adapter only uses the config-object form.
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
 * Builds a PrismaClient for any Queryable. Real pg.Pool instances are wrapped
 * directly; minimal mock Queryables (e.g. failing stubs injected by
 * health.test.ts) are wrapped in a QueryablePoolShim.
 */
export function createPrismaClientFromQueryable(queryable: Queryable): PrismaClient {
  if (queryable instanceof pg.Pool) {
    return createPrismaClientFromPool(queryable);
  }
  return createPrismaClientFromPool(new QueryablePoolShim(queryable));
}

/**
 * Returns a PrismaClient singleton bound to the active pg.Pool from db.ts.
 * Automatically rebuilds the client if db.ts closed and recreated the pool
 * (e.g., across isolated test suites).
 */
export function getPrismaClient(): PrismaClient {
  const activePool = getPool();
  if (sharedPrismaClient && sharedPrismaPool === activePool) {
    return sharedPrismaClient;
  }

  sharedPrismaPool = activePool;
  sharedPrismaClient = createPrismaClientFromPool(activePool);
  return sharedPrismaClient;
}

/**
 * Disconnects the cached PrismaClient singleton without prematurely ending
 * the externally owned pg.Pool (which db.ts closes via closePool()).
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
