import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';

import { SENSITIVE_INTERNAL_USER_FIELDS } from '@ransora/shared';

import {
  isForeignKeyConstraintError,
  isUniqueConstraintError,
  mapErrorToApiResponse,
} from '../../server/src/errors/AppError.ts';
import {
  createProjectMemberRepository,
  createProjectRepository,
  createRefreshTokenRepository,
  createUserRepository,
} from '../../server/src/repositories/index.ts';
import { hashPassword } from '../../server/src/security/passwordHash.ts';
import {
  type DevDatabaseSnapshot,
  readDevDatabaseSnapshot,
  resetVerifiedTestDatabaseTables,
  setupVerifiedTestDbContext,
  teardownTestDbContext,
  type TestDatabaseContext,
} from './helpers/testDbHarness.ts';

function sha256Hex(raw: string): string {
  return createHash('sha256').update(raw, 'utf8').digest('hex');
}

void describe('Phase 2 DB Integration — Users, Refresh-Token Families, Ownership Triggers & Project Memberships', () => {
  let ctx: TestDatabaseContext;
  let initialDevSnapshot: DevDatabaseSnapshot;

  before(async () => {
    ctx = await setupVerifiedTestDbContext();
    initialDevSnapshot = await readDevDatabaseSnapshot(ctx.devUrl);
  });

  beforeEach(async () => {
    await resetVerifiedTestDatabaseTables(ctx.testPool);
  });

  after(async () => {
    try {
      await resetVerifiedTestDatabaseTables(ctx.testPool);
      const afterDevSnapshot = await readDevDatabaseSnapshot(ctx.devUrl);
      assert.deepEqual(afterDevSnapshot, initialDevSnapshot);
    } finally {
      await teardownTestDbContext(ctx);
    }
  });

  void it('enforces user email case-insensitive uniqueness, password hash requirement, and strict DTO omission of sensitive fields', async () => {
    const userRepo = createUserRepository(() => ctx.prisma);
    const passwordHash = await hashPassword('UserPass!123');

    const alice = await userRepo.createUser({
      name: 'Alice Dev',
      email: 'Alice@Example.COM',
      passwordHash,
      role: 'member',
    });

    assert.equal(alice.email, 'alice@example.com');
    assert.equal(alice.role, 'member');
    for (const sensitiveKey of SENSITIVE_INTERNAL_USER_FIELDS) {
      assert.equal(sensitiveKey in alice, false);
    }

    const byEmail = await userRepo.findByEmail('ALICE@example.com');
    assert.ok(byEmail);
    assert.equal(byEmail.id, alice.id);
    assert.equal('passwordHash' in byEmail, false);

    const creds = await userRepo.findAuthCredentialsByEmail('ALICE@example.com');
    assert.ok(creds);
    assert.equal(creds.passwordHash, passwordHash);

    // Duplicate email (different casing) rejected by uq_users_email_lower -> 409 EMAIL_CONFLICT
    await assert.rejects(
      () =>
        userRepo.createUser({
          name: 'Alice Twin',
          email: 'alice@EXAMPLE.com',
          passwordHash,
        }),
      (err: unknown) => {
        const mapped = mapErrorToApiResponse(err);
        return (
          isUniqueConstraintError(err) &&
          mapped.statusCode === 409 &&
          mapped.body.error.code === 'EMAIL_CONFLICT'
        );
      },
    );

    // Blank password hash rejected by CHECK constraint
    await assert.rejects(
      () =>
        ctx.testPool.query(
          "INSERT INTO users (name, email, password_hash, role) VALUES ('Bad', 'bad@example.com', '   ', 'member');",
        ),
      { code: '23514' },
    );

    // Invalid global role rejected by CHECK constraint
    await assert.rejects(
      () =>
        ctx.testPool.query(
          "INSERT INTO users (name, email, password_hash, role) VALUES ('Bad', 'bad2@example.com', $1, 'superadmin');",
          [passwordHash],
        ),
      { code: '23514' },
    );
  });

  void it('manages refresh-token families, atomic rotation concurrency (FOR UPDATE), whole-family reuse revocation, and quiescent cleanup', async () => {
    const userRepo = createUserRepository(() => ctx.prisma);
    const tokenRepo = createRefreshTokenRepository(() => ctx.prisma);
    const pw = await hashPassword('RefreshTest!123');
    const user = await userRepo.createUser({
      name: 'Token Owner',
      email: 'tokens@example.com',
      passwordHash: pw,
    });

    const future = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const rootHash = sha256Hex('raw-token-root-1');
    const otherHash = sha256Hex('raw-token-other-session');

    // Enforce unique token_hash and valid SHA-256 hex format
    const root = await tokenRepo.createRootToken({
      userId: user.id,
      tokenHash: rootHash,
      expiresAt: future,
      userAgent: 'TestSuite/1.0',
    });
    assert.equal('tokenHash' in root, false);

    const otherSession = await tokenRepo.createRootToken({
      userId: user.id,
      tokenHash: otherHash,
      expiresAt: future,
    });
    assert.notEqual(root.familyId, otherSession.familyId);

    await assert.rejects(
      () =>
        tokenRepo.createRootToken({
          userId: user.id,
          tokenHash: rootHash,
          expiresAt: future,
        }),
      isUniqueConstraintError,
    );

    await assert.rejects(
      () =>
        ctx.testPool.query(
          "INSERT INTO refresh_tokens (user_id, family_id, token_hash, expires_at) VALUES ($1, gen_random_uuid(), 'not-hex', NOW() + INTERVAL '1 day');",
          [user.id],
        ),
      { code: '23514' },
    );

    // Concurrent refresh race on the SAME presented token -> FOR UPDATE allows exact one rotation & revokes family on the second!
    const nextHashA = sha256Hex('raw-token-rot-a');
    const nextHashB = sha256Hex('raw-token-rot-b');
    const [race1, race2] = await Promise.all([
      tokenRepo.rotateTokenAtomic({
        presentedTokenHash: rootHash,
        replacementTokenHash: nextHashA,
        expiresAt: future,
      }),
      tokenRepo.rotateTokenAtomic({
        presentedTokenHash: rootHash,
        replacementTokenHash: nextHashB,
        expiresAt: future,
      }),
    ]);

    const results = [race1, race2];
    const rotated = results.filter((r) => r.status === 'rotated');
    const reused = results.filter((r) => r.status === 'reused');
    assert.equal(rotated.length, 1);
    assert.equal(reused.length, 1);
    assert.equal(reused[0]?.familyId, root.familyId);

    // Compromised family must be completely revoked while independent session remains untouched!
    const familyTokens = await tokenRepo.listFamilyTokens(root.familyId);
    assert.equal(familyTokens.length, 2);
    assert.equal(
      familyTokens.every((t) => t.revokedAt !== null),
      true,
    );
    assert.equal(familyTokens[0]?.replacedById, familyTokens[1]?.id);

    const otherStillActive = await tokenRepo.findByTokenHash(otherHash);
    assert.ok(otherStillActive);
    assert.equal(otherStillActive.revokedAt, null);

    // Sequential rotation + reuse detection without concurrency race
    const seqRot = await tokenRepo.rotateTokenAtomic({
      presentedTokenHash: otherHash,
      replacementTokenHash: sha256Hex('raw-token-other-rot-2'),
      expiresAt: future,
    });
    assert.equal(seqRot.status, 'rotated');
    if (seqRot.status === 'rotated') {
      assert.equal(seqRot.token.familyId, otherSession.familyId);
    }

    // Replaying old otherHash revokes the entire otherSession family
    const replay = await tokenRepo.rotateTokenAtomic({
      presentedTokenHash: otherHash,
      replacementTokenHash: sha256Hex('raw-token-other-rot-3'),
      expiresAt: future,
    });
    assert.equal(replay.status, 'reused');
    const otherFamilyRows = await tokenRepo.listFamilyTokens(otherSession.familyId);
    assert.equal(
      otherFamilyRows.every((r) => r.revokedAt !== null),
      true,
    );

    // Quiescent retention cleanup:
    // 1) An old expired rotated ancestor inside an ACTIVE family MUST NOT be pruned (reuse protection intact)
    const slidingRes = await ctx.testPool.query<{ id: number }>(
      `INSERT INTO refresh_tokens (user_id, family_id, token_hash, created_at, expires_at, revoked_at)
       VALUES ($1, '11111111-1111-4111-8111-111111111111', $2, NOW() - INTERVAL '45 days', NOW() - INTERVAL '35 days', NOW() - INTERVAL '40 days')
       RETURNING id;`,
      [user.id, sha256Hex('sliding-old-ancestor')],
    );
    await ctx.testPool.query(
      `INSERT INTO refresh_tokens (user_id, family_id, token_hash, created_at, expires_at)
       VALUES ($1, '11111111-1111-4111-8111-111111111111', $2, NOW() - INTERVAL '1 day', NOW() + INTERVAL '6 days');`,
      [user.id, sha256Hex('sliding-live-leaf')],
    );
    // 2) An old quiescent family (>30 days past expiry & revocation) WITH a forward chain T1 -> T2
    const oldChild = await ctx.testPool.query<{ id: number }>(
      `INSERT INTO refresh_tokens (user_id, family_id, token_hash, created_at, expires_at, revoked_at)
       VALUES ($1, '22222222-2222-4222-8222-222222222222', $2, NOW() - INTERVAL '50 days', NOW() - INTERVAL '35 days', NOW() - INTERVAL '35 days')
       RETURNING id;`,
      [user.id, sha256Hex('quiescent-child')],
    );
    await ctx.testPool.query(
      `INSERT INTO refresh_tokens (user_id, family_id, token_hash, created_at, expires_at, revoked_at, replaced_by_id)
       VALUES ($1, '22222222-2222-4222-8222-222222222222', $2, NOW() - INTERVAL '60 days', NOW() - INTERVAL '50 days', NOW() - INTERVAL '50 days', $3);`,
      [user.id, sha256Hex('quiescent-parent'), oldChild.rows[0]?.id],
    );

    const pruned = await tokenRepo.cleanupQuiescentExpiredTokens(30, 100);
    assert.equal(pruned, 2);

    // Active sliding family ancestor remained preserved
    const stillThere = await ctx.testPool.query<{ count: number }>(
      'SELECT COUNT(*)::int AS count FROM refresh_tokens WHERE id = $1;',
      [slidingRes.rows[0]?.id],
    );
    assert.equal(stillThere.rows[0]?.count, 1);
  });

  void it('enforces deferred project ownership consistency triggers, atomic transfers, per-owner project uniqueness, and least-privilege membership isolation', async () => {
    const userRepo = createUserRepository(() => ctx.prisma);
    const projectRepo = createProjectRepository(() => ctx.prisma);
    const memberRepo = createProjectMemberRepository(() => ctx.prisma);
    const pw = await hashPassword('OwnerTest!123');

    const ownerA = await userRepo.createUser({
      name: 'Owner A',
      email: 'ownera@example.com',
      passwordHash: pw,
      role: 'admin',
    });
    const userB = await userRepo.createUser({
      name: 'Collaborator B',
      email: 'userb@example.com',
      passwordHash: pw,
      role: 'member',
    });

    // 1. Atomic project creation succeeds with matching owner membership
    const projectA = await projectRepo.createProjectWithOwner(ownerA.id, {
      name: 'Atlas Platform',
      description: 'Core project',
      status: 'active',
    });
    assert.equal(projectA.ownerId, ownerA.id);
    assert.equal(projectA.currentUserRole, 'owner');
    assert.equal(projectA.memberCount, 1);

    // 2. Per-owner case-insensitive uniqueness blocks Owner A duplicate, allows User B same name
    await assert.rejects(
      () =>
        projectRepo.createProjectWithOwner(ownerA.id, {
          name: 'atlas platform',
          description: 'Duplicate for same owner',
          status: 'active',
        }),
      (err: unknown) =>
        isUniqueConstraintError(err) &&
        mapErrorToApiResponse(err).body.error.code === 'PROJECT_NAME_CONFLICT',
    );

    const projectB = await projectRepo.createProjectWithOwner(userB.id, {
      name: 'Atlas Platform',
      description: 'Same name owned by different user',
      status: 'active',
    });
    assert.equal(projectB.ownerId, userB.id);

    // 3. Global admin ownerA MUST NOT implicitly see userB's project without membership (least-privilege)
    const ownerAVisibleProjects = await projectRepo.listProjectsForUser(ownerA.id);
    assert.deepEqual(
      ownerAVisibleProjects.map((p) => p.id),
      [projectA.id],
    );
    assert.equal(await projectRepo.findProjectByIdForUser(projectB.id, ownerA.id), null);

    // 4. Missing owner membership aborted at COMMIT by deferred trigger
    const txClient = await ctx.testPool.connect();
    try {
      await txClient.query('BEGIN');
      await txClient.query(
        "INSERT INTO projects (owner_id, name, description, status) VALUES ($1, 'Orphaned Commit', '', 'active');",
        [ownerA.id],
      );
      await assert.rejects(() => txClient.query('COMMIT'), { code: '23514' });
      await txClient.query('ROLLBACK');
    } finally {
      txClient.release();
    }

    // 5. Inserting a mismatched owner row in project_members aborts at COMMIT
    const mismatchClient = await ctx.testPool.connect();
    try {
      await mismatchClient.query('BEGIN');
      const pRes = await mismatchClient.query<{ id: number }>(
        "INSERT INTO projects (owner_id, name, description, status) VALUES ($1, 'Mismatch Project', '', 'active') RETURNING id;",
        [ownerA.id],
      );
      await mismatchClient.query(
        "INSERT INTO project_members (project_id, user_id, role) VALUES ($1, $2, 'owner');",
        [pRes.rows[0]?.id, userB.id],
      );
      await assert.rejects(() => mismatchClient.query('COMMIT'), { code: '23514' });
      await mismatchClient.query('ROLLBACK');
    } finally {
      mismatchClient.release();
    }

    // 6. Duplicate owner membership rejected by partial unique index uq_project_members_single_owner
    await assert.rejects(
      () =>
        ctx.testPool.query(
          "INSERT INTO project_members (project_id, user_id, role) VALUES ($1, $2, 'owner');",
          [projectA.id, userB.id],
        ),
      { code: '23505' },
    );

    // 7. Standalone removal or role downgrade of owner membership aborted cleanly
    await assert.rejects(
      () => memberRepo.removeMember(projectA.id, ownerA.id),
      /ownership consistency violation/,
    );
    await assert.rejects(
      () =>
        ctx.testPool.query(
          "UPDATE project_members SET role = 'editor' WHERE project_id = $1 AND user_id = $2;",
          [projectA.id, ownerA.id],
        ),
      { code: '23514' },
    );
    await assert.rejects(
      () => memberRepo.updateMemberRole(projectA.id, ownerA.id, 'viewer'),
      { code: 'OWNER_ROLE_IMMUTABLE' },
    );

    // 8. Membership uniqueness (adding duplicate member -> 409 MEMBER_ALREADY_EXISTS)
    await memberRepo.addMember(projectA.id, userB.id, 'editor');
    await assert.rejects(
      () => memberRepo.addMember(projectA.id, userB.id, 'viewer'),
      (err: unknown) =>
        isUniqueConstraintError(err) &&
        mapErrorToApiResponse(err).body.error.code === 'MEMBER_ALREADY_EXISTS',
    );

    // 9. Transferring projectA ('Atlas Platform') to userB while userB ALREADY owns 'Atlas Platform' fails on uq_projects_owner_name_lower and rolls back cleanly!
    await assert.rejects(
      () => projectRepo.transferOwnership(projectA.id, userB.id),
      (err: unknown) =>
        isUniqueConstraintError(err) &&
        mapErrorToApiResponse(err).body.error.code === 'PROJECT_NAME_CONFLICT',
    );
    assert.equal(await memberRepo.getMemberRole(projectA.id, ownerA.id), 'owner');
    assert.equal(await memberRepo.getMemberRole(projectA.id, userB.id), 'editor');

    // 10. Empty project deletion cascades project_members cleanly without deferred trigger conflict
    const deletedEmpty = await projectRepo.deleteProject(projectB.id);
    assert.equal(deletedEmpty, true);
    assert.equal(await projectRepo.existsById(projectB.id), false);

    // 11. Now that userB no longer owns an 'Atlas Platform' conflict, atomic ownership transfer commits cleanly!
    const transferred = await projectRepo.transferOwnership(projectA.id, userB.id);
    assert.ok(transferred);
    assert.equal(transferred.ownerId, userB.id);
    assert.equal(transferred.currentUserRole, 'owner');
    assert.equal(await memberRepo.getMemberRole(projectA.id, ownerA.id), 'editor');
    assert.equal(await memberRepo.getMemberRole(projectA.id, userB.id), 'owner');

    // 12. Deleting a user who still owns a project is blocked by fk_projects_owner_id ON DELETE RESTRICT
    await assert.rejects(
      () => ctx.testPool.query('DELETE FROM users WHERE id = $1;', [userB.id]),
      isForeignKeyConstraintError,
    );
  });
});
