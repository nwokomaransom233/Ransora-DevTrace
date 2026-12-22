import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { Prisma } from '../../server/src/generated/prisma/client.ts';
import { AppError, mapErrorToApiResponse } from '../../server/src/errors/AppError.ts';

void describe('Server AppError & PostgreSQL error envelope mapping', () => {
  void it('maps AppError cleanly to standardized ApiErrorResponse without exposing internals', () => {
    const err = new AppError(
      403,
      'FORBIDDEN',
      'Only project owners can delete projects.',
    );
    const mapped = mapErrorToApiResponse(err);

    assert.equal(mapped.statusCode, 403);
    assert.deepEqual(mapped.body, {
      success: false,
      error: {
        code: 'FORBIDDEN',
        message: 'Only project owners can delete projects.',
      },
    });
  });

  void it('maps PostgreSQL driver codes (23505, 23503, 23514, ECONNREFUSED) safely', () => {
    const uniqueErr = Object.assign(new Error('duplicate key value'), { code: '23505' });
    assert.equal(mapErrorToApiResponse(uniqueErr).statusCode, 409);

    const fkErr = Object.assign(new Error('fk violation'), { code: '23503' });
    assert.equal(mapErrorToApiResponse(fkErr).statusCode, 409);

    const checkErr = Object.assign(new Error('check violation'), { code: '23514' });
    assert.equal(mapErrorToApiResponse(checkErr).statusCode, 400);

    const downErr = Object.assign(new Error('secret connection string leaked here'), {
      code: 'ECONNREFUSED',
    });
    const mappedDown = mapErrorToApiResponse(downErr);
    assert.equal(mappedDown.statusCode, 503);
    assert.equal(mappedDown.body.error.code, 'DATABASE_UNAVAILABLE');
    assert.equal(mappedDown.body.error.message.includes('secret'), false);
  });

  void it('maps Prisma 7 adapter-pg P2002/P2003/P2025/P2039 constraint errors safely', () => {
    const emailConflict = new Prisma.PrismaClientKnownRequestError(
      'Unique constraint failed',
      {
        code: 'P2002',
        clientVersion: '7.10.1',
        meta: {
          driverAdapterError: {
            cause: {
              originalCode: '23505',
              constraint: { index: 'uq_users_email_lower' },
            },
          },
        },
      },
    );
    assert.equal(mapErrorToApiResponse(emailConflict).body.error.code, 'EMAIL_CONFLICT');

    const memberConflict = new Prisma.PrismaClientKnownRequestError(
      'Unique constraint failed',
      {
        code: 'P2002',
        clientVersion: '7.10.1',
        meta: {
          driverAdapterError: {
            cause: {
              originalCode: '23505',
              constraint: { index: 'project_members_pkey' },
            },
          },
        },
      },
    );
    assert.equal(
      mapErrorToApiResponse(memberConflict).body.error.code,
      'MEMBER_ALREADY_EXISTS',
    );

    const checkWrapped = new Prisma.PrismaClientKnownRequestError('Check failed', {
      code: 'P2039',
      clientVersion: '7.10.1',
      meta: {
        driverAdapterError: {
          cause: {
            originalCode: '23514',
          },
        },
      },
    });
    assert.equal(mapErrorToApiResponse(checkWrapped).statusCode, 400);
    assert.equal(mapErrorToApiResponse(checkWrapped).body.error.code, 'VALIDATION_ERROR');

    const notFound = new Prisma.PrismaClientKnownRequestError('Record missing', {
      code: 'P2025',
      clientVersion: '7.10.1',
    });
    assert.equal(mapErrorToApiResponse(notFound).statusCode, 404);
    assert.equal(mapErrorToApiResponse(notFound).body.error.code, 'NOT_FOUND');
  });

  void it('never leaks unexpected exception messages in 500 responses', () => {
    const unknown = new Error('SELECT password_hash FROM users WHERE ...');
    const mapped = mapErrorToApiResponse(unknown);

    assert.equal(mapped.statusCode, 500);
    assert.equal(mapped.body.error.code, 'INTERNAL_SERVER_ERROR');
    assert.equal(mapped.body.error.message.includes('password_hash'), false);
  });
});
