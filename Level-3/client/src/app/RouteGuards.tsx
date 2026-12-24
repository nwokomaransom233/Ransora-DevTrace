import type { GlobalRole } from '@ransora/shared';
import { Link, Navigate, Outlet, useLocation } from 'react-router-dom';

import { AlertBanner } from '../components/ui/AlertBanner';
import { Card } from '../components/ui/Card';
import { LoadingState } from '../components/ui/LoadingState';
import { useAuth } from '../context/AuthContext';
import { resolveSafeRedirect } from '../lib/navigation';

export function ProtectedRoute() {
  const { status, isAuthenticated } = useAuth();
  const location = useLocation();

  if (status === 'initializing') {
    return (
      <main className="auth-page">
        <div className="auth-card">
          <LoadingState label="Restoring session..." />
        </div>
      </main>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  return <Outlet />;
}

export function GuestOnlyRoute() {
  const { status, isAuthenticated } = useAuth();
  const location = useLocation();

  if (status === 'initializing') {
    return (
      <main className="auth-page">
        <div className="auth-card">
          <LoadingState label="Checking session..." />
        </div>
      </main>
    );
  }

  if (isAuthenticated) {
    return <Navigate to={resolveSafeRedirect(location.state)} replace />;
  }

  return <Outlet />;
}

export function RoleRoute({
  allowedRoles,
}: {
  readonly allowedRoles: readonly GlobalRole[];
}) {
  const { user } = useAuth();

  if (!user || !allowedRoles.includes(user.role)) {
    return (
      <Card
        title="Access Restricted"
        subtitle="You do not have permission to open this workspace section."
      >
        <AlertBanner
          tone="warning"
          message="Global administrator privileges are required for this page. All authorization rules are enforced by the backend."
        />
        <div>
          <Link to="/" className="btn btn-secondary btn-sm">
            Return to Dashboard
          </Link>
        </div>
      </Card>
    );
  }

  return <Outlet />;
}
