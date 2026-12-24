interface RedirectLocationState {
  readonly from?: {
    readonly pathname?: string;
    readonly search?: string;
  };
}

/**
 * Resolves a safe internal app-relative redirect path from router location state,
 * preventing open redirects or auth-route redirect loops.
 */
export function resolveSafeRedirect(state: unknown): string {
  if (typeof state !== 'object' || state === null || !('from' in state)) {
    return '/';
  }

  const candidate = (state as RedirectLocationState).from;
  if (!candidate || typeof candidate.pathname !== 'string') {
    return '/';
  }

  const path = `${candidate.pathname}${candidate.search ?? ''}`;
  if (
    !path.startsWith('/') ||
    path.startsWith('//') ||
    path === '/login' ||
    path === '/register'
  ) {
    return '/';
  }

  return path;
}
