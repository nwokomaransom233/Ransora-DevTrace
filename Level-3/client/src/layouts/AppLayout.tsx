import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';

import { GlobalRoleBadge } from '../components/ui/Badge';
import { BrandIcon } from '../components/ui/BrandIcon';
import { Button } from '../components/ui/Button';
import { useAuth } from '../context/AuthContext';
import { useRealtime, type SocketConnectionStatus } from '../context/RealtimeContext';
import { useApiHealth, type ApiHealthState } from '../hooks/useApiHealth';

function getApiBadgeMeta(state: ApiHealthState): {
  readonly className: string;
  readonly label: string;
} {
  switch (state) {
    case 'online':
      return { className: 'is-connected', label: 'API Online' };
    case 'degraded':
      return { className: 'is-warning', label: 'API Degraded' };
    case 'checking':
      return { className: '', label: 'Checking API...' };
    case 'offline':
    default:
      return { className: 'is-error', label: 'API Offline' };
  }
}

function getSocketBadgeMeta(status: SocketConnectionStatus): {
  readonly className: string;
  readonly label: string;
} {
  switch (status) {
    case 'connected':
      return { className: 'is-connected', label: 'Live' };
    case 'connecting':
    case 'reconnecting':
      return {
        className: 'is-warning',
        label: status === 'reconnecting' ? 'Reconnecting...' : 'Connecting...',
      };
    case 'error':
      return { className: 'is-error', label: 'Realtime Error' };
    case 'disconnected':
    default:
      return { className: '', label: 'Realtime Offline' };
  }
}

export function AppLayout() {
  const { user, logout } = useAuth();
  const { socketStatus, unreadCount } = useRealtime();
  const { state: apiHealth } = useApiHealth(true);
  const location = useLocation();

  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  useEffect(() => {
    setIsSidebarOpen(false);
  }, [location.pathname, location.search]);

  const apiBadge = getApiBadgeMeta(apiHealth);
  const socketBadge = getSocketBadgeMeta(socketStatus);
  const showApiBadge = apiHealth === 'degraded' || apiHealth === 'offline';
  const showSocketBadge = socketStatus === 'reconnecting' || socketStatus === 'error';
  const canViewAdmin = user?.role === 'super_admin' || user?.role === 'admin';

  const handleLogout = async () => {
    setIsLoggingOut(true);
    try {
      await logout();
    } finally {
      setIsLoggingOut(false);
    }
  };

  return (
    <div className="app-shell">
      <div
        className={`sidebar-backdrop ${isSidebarOpen ? 'is-open' : ''}`.trim()}
        onClick={() => setIsSidebarOpen(false)}
        aria-hidden="true"
      />

      <aside
        className={`sidebar ${isSidebarOpen ? 'is-open' : ''}`.trim()}
        aria-label="Primary navigation"
      >
        <div className="sidebar-header">
          <Link to="/" className="brand-mark">
            <BrandIcon size={38} />
            <div>
              <p className="brand-title">Ransora DevTrace</p>
              <p className="brand-subtitle">Level 3 Collaboration</p>
            </div>
          </Link>
          <button
            type="button"
            className="sidebar-close-btn"
            onClick={() => setIsSidebarOpen(false)}
            aria-label="Close navigation menu"
          >
            ✕
          </button>
        </div>

        <nav className="sidebar-nav-section" aria-label="Workspace routes">
          <span className="sidebar-section-label">Workspace</span>
          <div className="sidebar-nav-list">
            <NavLink
              to="/"
              end
              className={({ isActive }) =>
                `sidebar-nav-link ${isActive ? 'is-active' : ''}`.trim()
              }
            >
              <span className="sidebar-nav-link-left">Dashboard</span>
            </NavLink>

            <NavLink
              to="/projects"
              className={({ isActive }) =>
                `sidebar-nav-link ${isActive ? 'is-active' : ''}`.trim()
              }
            >
              <span className="sidebar-nav-link-left">Projects</span>
            </NavLink>

            <NavLink
              to="/tasks"
              className={({ isActive }) =>
                `sidebar-nav-link ${isActive ? 'is-active' : ''}`.trim()
              }
            >
              <span className="sidebar-nav-link-left">Tasks</span>
            </NavLink>

            <NavLink
              to="/notifications"
              className={({ isActive }) =>
                `sidebar-nav-link ${isActive ? 'is-active' : ''}`.trim()
              }
            >
              <span className="sidebar-nav-link-left">Notifications</span>
              {unreadCount > 0 ? (
                <span className="sidebar-nav-pill" aria-label={`${unreadCount} unread`}>
                  {unreadCount}
                </span>
              ) : null}
            </NavLink>
          </div>
        </nav>

        <nav className="sidebar-nav-section" aria-label="Account and governance routes">
          <span className="sidebar-section-label">Account</span>
          <div className="sidebar-nav-list">
            <NavLink
              to="/profile"
              className={({ isActive }) =>
                `sidebar-nav-link ${isActive ? 'is-active' : ''}`.trim()
              }
            >
              <span className="sidebar-nav-link-left">Profile & Security</span>
            </NavLink>

            {canViewAdmin ? (
              <NavLink
                to="/admin"
                className={({ isActive }) =>
                  `sidebar-nav-link ${isActive ? 'is-active' : ''}`.trim()
                }
              >
                <span className="sidebar-nav-link-left">Administration</span>
              </NavLink>
            ) : null}
          </div>
        </nav>

        <div className="sidebar-footer">
          {user ? (
            <div className="sidebar-user-card">
              <span className="sidebar-user-name">{user.name}</span>
              <span className="sidebar-user-email">{user.email}</span>
              <div>
                <GlobalRoleBadge role={user.role} />
              </div>
            </div>
          ) : null}

          <Button
            variant="secondary"
            fullWidth
            disabled={isLoggingOut}
            onClick={() => {
              void handleLogout();
            }}
          >
            {isLoggingOut ? 'Signing Out...' : 'Sign Out'}
          </Button>
        </div>
      </aside>

      <div className="app-main">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="topbar-menu-btn"
              onClick={() => setIsSidebarOpen(true)}
              aria-label="Open navigation menu"
              aria-expanded={isSidebarOpen}
            >
              ☰
            </button>
            <div className="topbar-heading">
              <h1 className="topbar-title">Engineering Workspace</h1>
              <p className="topbar-subtitle">
                Multi-user project delivery & real-time alerts
              </p>
            </div>
          </div>

          <div className="topbar-right">
            {showApiBadge ? (
              <span className={`status-pill ${apiBadge.className}`.trim()}>
                <span className="status-dot" aria-hidden="true" />
                <span>{apiBadge.label}</span>
              </span>
            ) : null}

            {showSocketBadge ? (
              <span className={`status-pill ${socketBadge.className}`.trim()}>
                <span className="status-dot" aria-hidden="true" />
                <span>{socketBadge.label}</span>
              </span>
            ) : null}

            <Link to="/notifications" className="btn btn-secondary btn-sm">
              Inbox ({unreadCount})
            </Link>
          </div>
        </header>

        <main className="page-content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
