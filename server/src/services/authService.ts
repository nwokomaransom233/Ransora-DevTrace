import type {
  AuthSessionPayload,
  ChangePasswordConfirmationPayload,
  LogoutAllConfirmationPayload,
  LogoutConfirmationPayload,
  SanitizedChangePasswordPayload,
  SanitizedLoginPayload,
  SanitizedRegisterPayload,
  UserPublic,
} from '@ransora/shared';

import { assertValidJwtSecret } from '../config/env.ts';
import { getPrismaClient } from '../config/prisma.ts';
import { AppError } from '../errors/AppError.ts';
import type { PrismaClient } from '../generated/prisma/client.ts';
import type { AppLogger } from '../logging/logger.ts';
import type { RefreshTokenRepository } from '../repositories/refreshTokenRepository.ts';
import {
  type PrismaExecutor,
  runInTransaction,
} from '../repositories/repositoryUtils.ts';
import type { UserRepository } from '../repositories/userRepository.ts';
import type { AccessTokenService } from '../security/jwt.ts';
import { hashPassword, verifyPassword } from '../security/passwordHash.ts';
import {
  generateOpaqueRefreshToken,
  hashRefreshToken,
} from '../security/refreshToken.ts';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export interface AuthSessionResult {
  readonly session: AuthSessionPayload;
  readonly refreshToken: string;
}

export interface AuthRequestMetadata {
  readonly userAgent?: string;
}

export interface AuthServiceDependencies {
  readonly userRepository: UserRepository;
  readonly refreshTokenRepository: RefreshTokenRepository;
  readonly accessTokenService: AccessTokenService;
  readonly refreshSecret: string;
  readonly refreshExpiresDays: number;
  readonly resolvePrisma?: () => PrismaClient;
  readonly passwordHasher?: {
    readonly hash: typeof hashPassword;
    readonly verify: typeof verifyPassword;
  };
  readonly logger?: AppLogger;
}

export interface AuthService {
  register(
    input: SanitizedRegisterPayload,
    metadata?: AuthRequestMetadata,
  ): Promise<AuthSessionResult>;
  login(
    input: SanitizedLoginPayload,
    metadata?: AuthRequestMetadata,
  ): Promise<AuthSessionResult>;
  refreshSession(
    rawRefreshToken: string | null,
    metadata?: AuthRequestMetadata,
  ): Promise<AuthSessionResult>;
  logout(rawRefreshToken: string | null): Promise<LogoutConfirmationPayload>;
  logoutAll(userId: number): Promise<LogoutAllConfirmationPayload>;
  getCurrentUser(userId: number): Promise<UserPublic>;
  changePassword(
    userId: number,
    input: SanitizedChangePasswordPayload,
  ): Promise<ChangePasswordConfirmationPayload>;
}

/**
 * Core authentication service coordinating registration (strictly `member`),
 * scrypt credential verification with timing-safe dummy checks, HS256 JWT access tokens,
 * opaque HMAC-SHA256 refresh-token families, rotation/reuse revocation, logout, and
 * atomic password updates.
 */
export function createAuthService(deps: AuthServiceDependencies): AuthService {
  const validatedRefreshSecret = assertValidJwtSecret(
    deps.refreshSecret,
    'JWT_REFRESH_SECRET',
  );
  if (!Number.isInteger(deps.refreshExpiresDays) || deps.refreshExpiresDays < 1) {
    throw new Error('AuthService refreshExpiresDays must be a positive integer.');
  }

  const resolvePrisma = deps.resolvePrisma ?? getPrismaClient;
  const hashFn = deps.passwordHasher?.hash ?? hashPassword;
  const verifyFn = deps.passwordHasher?.verify ?? verifyPassword;

  let dummyPasswordHashPromise: Promise<string> | null = null;
  function getDummyPasswordHash(): Promise<string> {
    if (!dummyPasswordHashPromise) {
      dummyPasswordHashPromise = hashFn('dummy-timing-guard-placeholder-secret');
    }
    return dummyPasswordHashPromise;
  }

  function computeRefreshExpiry(): Date {
    return new Date(Date.now() + deps.refreshExpiresDays * MS_PER_DAY);
  }

  async function runTransaction<T>(work: (tx: PrismaExecutor) => Promise<T>): Promise<T> {
    return runInTransaction(resolvePrisma, (trx) => work(trx));
  }

  function buildAuthSessionResult(
    user: UserPublic,
    rawRefreshToken: string,
  ): AuthSessionResult {
    const signedAccess = deps.accessTokenService.signAccessToken({
      userId: user.id,
      role: user.role,
    });

    return {
      session: {
        accessToken: signedAccess.token,
        tokenType: 'Bearer',
        expiresInSeconds: signedAccess.expiresInSeconds,
        user,
      },
      refreshToken: rawRefreshToken,
    };
  }

  return {
    async register(
      input: SanitizedRegisterPayload,
      metadata: AuthRequestMetadata = {},
    ): Promise<AuthSessionResult> {
      const passwordHash = await hashFn(input.password);
      const rawRefreshToken = generateOpaqueRefreshToken();
      const refreshTokenHash = hashRefreshToken(rawRefreshToken, validatedRefreshSecret);
      const refreshExpiresAt = computeRefreshExpiry();

      const createdUser = await runTransaction(async (tx) => {
        const user = await deps.userRepository.createUser(
          {
            name: input.name,
            email: input.email,
            passwordHash,
            role: 'member',
            isActive: true,
          },
          tx,
        );

        await deps.refreshTokenRepository.createRootToken(
          {
            userId: user.id,
            tokenHash: refreshTokenHash,
            expiresAt: refreshExpiresAt,
            ...(metadata.userAgent ? { userAgent: metadata.userAgent } : {}),
          },
          tx,
        );

        return user;
      });

      return buildAuthSessionResult(createdUser, rawRefreshToken);
    },

    async login(
      input: SanitizedLoginPayload,
      metadata: AuthRequestMetadata = {},
    ): Promise<AuthSessionResult> {
      const authRecord = await deps.userRepository.findAuthCredentialsByEmail(
        input.email,
      );
      const candidateHash = authRecord
        ? authRecord.passwordHash
        : await getDummyPasswordHash();
      const passwordValid = await verifyFn(input.password, candidateHash);

      if (!authRecord || !passwordValid) {
        throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
      }

      if (!authRecord.user.isActive) {
        throw new AppError(
          403,
          'ACCOUNT_DISABLED',
          'This user account has been disabled.',
        );
      }

      const rawRefreshToken = generateOpaqueRefreshToken();
      const refreshTokenHash = hashRefreshToken(rawRefreshToken, validatedRefreshSecret);
      await deps.refreshTokenRepository.createRootToken({
        userId: authRecord.user.id,
        tokenHash: refreshTokenHash,
        expiresAt: computeRefreshExpiry(),
        ...(metadata.userAgent ? { userAgent: metadata.userAgent } : {}),
      });

      return buildAuthSessionResult(authRecord.user, rawRefreshToken);
    },

    async refreshSession(
      rawRefreshToken: string | null,
      metadata: AuthRequestMetadata = {},
    ): Promise<AuthSessionResult> {
      if (!rawRefreshToken) {
        throw new AppError(401, 'UNAUTHORIZED', 'Refresh token cookie is required.');
      }

      const presentedTokenHash = hashRefreshToken(
        rawRefreshToken,
        validatedRefreshSecret,
      );
      const nextRawRefreshToken = generateOpaqueRefreshToken();
      const replacementTokenHash = hashRefreshToken(
        nextRawRefreshToken,
        validatedRefreshSecret,
      );

      const rotationResult = await deps.refreshTokenRepository.rotateTokenAtomic({
        presentedTokenHash,
        replacementTokenHash,
        expiresAt: computeRefreshExpiry(),
        ...(metadata.userAgent ? { userAgent: metadata.userAgent } : {}),
      });

      if (rotationResult.status === 'account_disabled') {
        throw new AppError(
          403,
          'ACCOUNT_DISABLED',
          'This user account has been disabled.',
        );
      }

      if (rotationResult.status === 'invalid' || rotationResult.status === 'expired') {
        throw new AppError(
          401,
          rotationResult.status === 'expired' ? 'TOKEN_EXPIRED' : 'TOKEN_INVALID',
          rotationResult.status === 'expired'
            ? 'Refresh token has expired.'
            : 'Refresh token is invalid or has been revoked.',
        );
      }

      if (rotationResult.status === 'reused') {
        deps.logger?.warn(
          {
            securityEvent: 'refresh_token_reuse_detected',
            userId: rotationResult.userId,
            familyId: rotationResult.familyId,
            revokedCount: rotationResult.revokedCount,
          },
          'Refresh token reuse detected; revoked token family.',
        );
        throw new AppError(
          401,
          'TOKEN_INVALID',
          'Refresh token reuse detected; session family has been revoked.',
        );
      }

      if (rotationResult.status !== 'rotated') {
        throw new AppError(
          401,
          'TOKEN_INVALID',
          'Refresh token is invalid or has been revoked.',
        );
      }

      return buildAuthSessionResult(rotationResult.user, nextRawRefreshToken);
    },

    async logout(rawRefreshToken: string | null): Promise<LogoutConfirmationPayload> {
      if (rawRefreshToken) {
        const tokenHash = hashRefreshToken(rawRefreshToken, validatedRefreshSecret);
        await deps.refreshTokenRepository.revokeByTokenHash(tokenHash);
      }

      return { loggedOut: true };
    },

    async logoutAll(userId: number): Promise<LogoutAllConfirmationPayload> {
      const revokedCount = await deps.refreshTokenRepository.revokeAllForUser(userId);
      return {
        loggedOut: true,
        revokedCount,
      };
    },

    async getCurrentUser(userId: number): Promise<UserPublic> {
      const user = await deps.userRepository.findById(userId);
      if (!user) {
        throw new AppError(
          401,
          'TOKEN_INVALID',
          'Authenticated user account no longer exists.',
        );
      }

      if (!user.isActive) {
        throw new AppError(
          403,
          'ACCOUNT_DISABLED',
          'This user account has been disabled.',
        );
      }

      return user;
    },

    async changePassword(
      userId: number,
      input: SanitizedChangePasswordPayload,
    ): Promise<ChangePasswordConfirmationPayload> {
      if (input.currentPassword === input.newPassword) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          'newPassword must be different from currentPassword.',
        );
      }

      const revokedSessionCount = await runTransaction(async (tx) => {
        const lockedRecord = await deps.userRepository.findAuthCredentialsByIdForUpdate(
          userId,
          tx,
        );
        if (!lockedRecord) {
          throw new AppError(
            401,
            'TOKEN_INVALID',
            'Authenticated user account no longer exists.',
          );
        }

        if (!lockedRecord.user.isActive) {
          throw new AppError(
            403,
            'ACCOUNT_DISABLED',
            'This user account has been disabled.',
          );
        }

        const currentMatches = await verifyFn(
          input.currentPassword,
          lockedRecord.passwordHash,
        );
        if (!currentMatches) {
          throw new AppError(
            401,
            'INVALID_CREDENTIALS',
            'Current password is incorrect.',
          );
        }

        const newPasswordHash = await hashFn(input.newPassword);

        const updated = await deps.userRepository.updateProfile(
          userId,
          { passwordHash: newPasswordHash },
          tx,
        );
        if (!updated) {
          throw new AppError(
            401,
            'TOKEN_INVALID',
            'Authenticated user account no longer exists.',
          );
        }

        return deps.refreshTokenRepository.revokeAllForUser(userId, tx);
      });

      return {
        passwordChanged: true,
        revokedSessionCount,
      };
    },
  };
}
