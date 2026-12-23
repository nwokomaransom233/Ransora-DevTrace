import type {
  AuthSessionPayload,
  LoginInput,
  LogoutAllConfirmationPayload,
  RegisterInput,
  UserPublic,
} from '@ransora/shared';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import { authApi } from '../services/authApi';
import { configureApiAuthBridge } from '../services/httpClient';

export type AuthStatus = 'initializing' | 'authenticated' | 'unauthenticated';

export interface AuthContextValue {
  readonly status: AuthStatus;
  readonly user: UserPublic | null;
  readonly accessToken: string | null;
  readonly isAuthenticated: boolean;
  readonly sessionMessage: string | null;
  readonly login: (input: LoginInput) => Promise<UserPublic>;
  readonly register: (input: RegisterInput) => Promise<UserPublic>;
  readonly logout: (reason?: string) => Promise<void>;
  readonly logoutAll: () => Promise<LogoutAllConfirmationPayload>;
  readonly refreshSession: () => Promise<string | null>;
  readonly terminateSession: (reason?: string) => void;
  readonly updateUserState: (nextUser: UserPublic) => void;
  readonly clearSessionMessage: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export interface AuthProviderProps {
  readonly children: ReactNode;
  readonly disableInitialRefresh?: boolean;
  readonly initialSession?: {
    readonly user: UserPublic;
    readonly accessToken: string;
  } | null;
}

export function AuthProvider({
  children,
  disableInitialRefresh = false,
  initialSession = null,
}: AuthProviderProps) {
  const [status, setStatus] = useState<AuthStatus>(
    initialSession
      ? 'authenticated'
      : disableInitialRefresh
        ? 'unauthenticated'
        : 'initializing',
  );
  const [user, setUser] = useState<UserPublic | null>(initialSession?.user ?? null);
  const [accessToken, setAccessToken] = useState<string | null>(
    initialSession?.accessToken ?? null,
  );
  const [sessionMessage, setSessionMessage] = useState<string | null>(null);

  const accessTokenRef = useRef<string | null>(initialSession?.accessToken ?? null);
  const refreshPromiseRef = useRef<Promise<string | null> | null>(null);
  const sessionEpochRef = useRef(0);

  const applySession = useCallback((payload: AuthSessionPayload) => {
    sessionEpochRef.current += 1;
    accessTokenRef.current = payload.accessToken;
    setAccessToken(payload.accessToken);
    setUser(payload.user);
    setStatus('authenticated');
    setSessionMessage(null);
  }, []);

  const clearSession = useCallback((reason?: string) => {
    sessionEpochRef.current += 1;
    accessTokenRef.current = null;
    setAccessToken(null);
    setUser(null);
    setStatus('unauthenticated');
    setSessionMessage(reason ?? null);
  }, []);

  const refreshSession = useCallback(async (): Promise<string | null> => {
    if (refreshPromiseRef.current) {
      return refreshPromiseRef.current;
    }

    const epochAtStart = sessionEpochRef.current;

    const promise = (async () => {
      try {
        const session = await authApi.refresh();
        if (sessionEpochRef.current !== epochAtStart) {
          return null;
        }
        accessTokenRef.current = session.accessToken;
        setAccessToken(session.accessToken);
        setUser(session.user);
        setStatus('authenticated');
        return session.accessToken;
      } catch {
        if (sessionEpochRef.current === epochAtStart) {
          const hadAuthenticatedUser = accessTokenRef.current !== null;
          clearSession(
            hadAuthenticatedUser
              ? 'Your session expired. Please sign in again.'
              : undefined,
          );
        }
        return null;
      } finally {
        refreshPromiseRef.current = null;
      }
    })();

    refreshPromiseRef.current = promise;
    return promise;
  }, [clearSession]);

  const terminateSession = useCallback(
    (reason?: string) => {
      clearSession(reason);
    },
    [clearSession],
  );

  // Register live API bridge synchronously before children mount effects run.
  configureApiAuthBridge({
    getAccessToken: () => accessTokenRef.current,
    refreshAccessToken: refreshSession,
    onAccountDisabled: (message) => {
      terminateSession(message);
    },
  });

  useEffect(() => {
    if (disableInitialRefresh || initialSession) {
      return;
    }

    let cancelled = false;
    void (async () => {
      const token = await refreshSession();
      if (cancelled) {
        return;
      }
      if (!token) {
        setStatus((current) =>
          current === 'initializing' ? 'unauthenticated' : current,
        );
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [disableInitialRefresh, initialSession, refreshSession]);

  const login = useCallback(
    async (input: LoginInput): Promise<UserPublic> => {
      const session = await authApi.login(input);
      applySession(session);
      return session.user;
    },
    [applySession],
  );

  const register = useCallback(
    async (input: RegisterInput): Promise<UserPublic> => {
      const session = await authApi.register(input);
      applySession(session);
      return session.user;
    },
    [applySession],
  );

  const logout = useCallback(
    async (reason?: string): Promise<void> => {
      try {
        await authApi.logout();
      } catch {
        // Always terminate local in-memory credentials even if server logout fails.
      } finally {
        clearSession(reason);
      }
    },
    [clearSession],
  );

  const logoutAll = useCallback(async (): Promise<LogoutAllConfirmationPayload> => {
    const result = await authApi.logoutAll();
    clearSession('Signed out of all devices cleanly.');
    return result;
  }, [clearSession]);

  const updateUserState = useCallback((nextUser: UserPublic) => {
    setUser(nextUser);
  }, []);

  const clearSessionMessage = useCallback(() => {
    setSessionMessage(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        status,
        user,
        accessToken,
        isAuthenticated:
          status === 'authenticated' && user !== null && accessToken !== null,
        sessionMessage,
        login,
        register,
        logout,
        logoutAll,
        refreshSession,
        terminateSession,
        updateUserState,
        clearSessionMessage,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider.');
  }
  return ctx;
}
