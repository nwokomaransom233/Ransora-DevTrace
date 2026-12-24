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

  void it('maps PostgreSQL driver codes (23505, 23503, 23514, ECONNREFUSED) safely without blind PROJECT_HAS_TASKS assumptions', () => {
    const uniqueErr = Object.assign(new Error('duplicate key value'), { code: '23505' });
    assert.equal(mapErrorToApiResponse(uniqueErr).statusCode, 409);

    // A4.3: generic/uncontextualized 23503 MUST NOT assume PROJECT_HAS_TASKS
    const bareFkErr = Object.assign(new Error('fk violation'), { code: '23503' });
    const bareFkMapped = mapErrorToApiResponse(bareFkErr);
    assert.equal(bareFkMapped.statusCode, 400);
    assert.equal(bareFkMapped.body.error.code, 'VALIDATION_ERROR');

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

  void it('maps Prisma 7 adapter-pg P2002/P2003/P2025/P2039 constraint errors explicitly by domain', () => {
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

    const superAdminConflict = new Prisma.PrismaClientKnownRequestError(
      'Unique constraint failed',
      {
        code: 'P2002',
        clientVersion: '7.10.1',
        meta: {
          driverAdapterError: {
            cause: {
              originalCode: '23505',
              constraint: { index: 'uq_users_single_super_admin' },
            },
          },
        },
      },
    );
    const mappedSuperAdminConflict = mapErrorToApiResponse(superAdminConflict);
    assert.equal(mappedSuperAdminConflict.statusCode, 409);
    assert.equal(mappedSuperAdminConflict.body.error.code, 'SUPER_ADMIN_ALREADY_EXISTS');

    const projectNameConflict = new Prisma.PrismaClientKnownRequestError(
      'Unique constraint failed',
      {
        code: 'P2002',
        clientVersion: '7.10.1',
        meta: {
          driverAdapterError: {
            cause: {
              originalCode: '23505',
              constraint: { index: 'uq_projects_owner_name_lower' },
            },
          },
        },
      },
    );
    assert.equal(
      mapErrorToApiResponse(projectNameConflict).body.error.code,
      'PROJECT_NAME_CONFLICT',
    );

    const invalidAssigneeFk = new Prisma.PrismaClientKnownRequestError(
      'Foreign key constraint failed',
      {
        code: 'P2003',
        clientVersion: '7.10.1',
        meta: {
          driverAdapterError: {
            cause: {
              originalCode: '23503',
              constraint: { index: 'fk_tasks_project_assignee' },
            },
          },
        },
      },
    );
    assert.equal(mapErrorToApiResponse(invalidAssigneeFk).statusCode, 400);
    assert.equal(
      mapErrorToApiResponse(invalidAssigneeFk).body.error.code,
      'VALIDATION_ERROR',
    );

    const missingProjectFk = new Prisma.PrismaClientKnownRequestError(
      'Foreign key constraint failed',
      {
        code: 'P2003',
        clientVersion: '7.10.1',
        meta: {
          driverAdapterError: {
            cause: {
              originalCode: '23503',
              originalMessage:
                'insert or update on table "tasks" violates foreign key constraint "fk_tasks_project_id"',
              constraint: { index: 'fk_tasks_project_id' },
            },
          },
        },
      },
    );
    assert.equal(mapErrorToApiResponse(missingProjectFk).statusCode, 404);
    assert.equal(
      mapErrorToApiResponse(missingProjectFk).body.error.code,
      'PROJECT_NOT_FOUND',
    );

    const deleteProjectWithTasksFk = new Prisma.PrismaClientKnownRequestError(
      'Foreign key constraint failed',
      {
        code: 'P2003',
        clientVersion: '7.10.1',
        meta: {
          driverAdapterError: {
            cause: {
              originalCode: '23503',
              originalMessage:
                'update or delete on table "projects" violates foreign key constraint "fk_tasks_project_id" on table "tasks"',
              constraint: { index: 'fk_tasks_project_id' },
            },
          },
        },
      },
    );
    assert.equal(mapErrorToApiResponse(deleteProjectWithTasksFk).statusCode, 409);
    assert.equal(
      mapErrorToApiResponse(deleteProjectWithTasksFk).body.error.code,
      'PROJECT_HAS_TASKS',
    );

    const missingUserFk = new Prisma.PrismaClientKnownRequestError(
      'Foreign key constraint failed',
      {
        code: 'P2003',
        clientVersion: '7.10.1',
        meta: {
          driverAdapterError: {
            cause: {
              originalCode: '23503',
              constraint: { index: 'fk_project_members_user_id' },
            },
          },
        },
      },
    );
    assert.equal(mapErrorToApiResponse(missingUserFk).statusCode, 404);
    assert.equal(mapErrorToApiResponse(missingUserFk).body.error.code, 'USER_NOT_FOUND');

    const unknownPrismaFk = new Prisma.PrismaClientKnownRequestError(
      'Foreign key constraint failed',
      {
        code: 'P2003',
        clientVersion: '7.10.1',
      },
    );
    assert.equal(mapErrorToApiResponse(unknownPrismaFk).statusCode, 400);
    assert.equal(
      mapErrorToApiResponse(unknownPrismaFk).body.error.code,
      'VALIDATION_ERROR',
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
