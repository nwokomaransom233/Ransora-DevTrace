import { Button } from '../common/Button';

export type ApiConnectionBadgeState = 'idle' | 'online' | 'offline';

export interface TopbarProps {
  readonly title?: string;
  readonly subtitle?: string;
  readonly apiStatus: ApiConnectionBadgeState;
  readonly isSidebarOpen: boolean;
  readonly isRefreshing?: boolean;
  readonly onToggleSidebar: () => void;
  readonly onRefresh: () => void;
  readonly onOpenProjects: () => void;
  readonly onCreateTask: () => void;
}

function getApiStatusLabel(status: ApiConnectionBadgeState): string {
  if (status === 'online') {
    return 'API Connected';
  }
  if (status === 'offline') {
    return 'Disconnected';
  }
  return 'Awaiting Sync';
}

/**
 * Clean white header bar displaying mobile navigation toggle, live API/DB
 * connectivity pill, refresh action, and primary task/project controls.
 */
export function Topbar({
  title = 'Engineering Task Board',
  subtitle = 'Track projects, sprint milestones, and database-backed deliverables',
  apiStatus,
  isSidebarOpen,
  isRefreshing = false,
  onToggleSidebar,
  onRefresh,
  onOpenProjects,
  onCreateTask,
}: TopbarProps) {
  const statusClass =
    apiStatus === 'online'
      ? 'is-online'
      : apiStatus === 'offline'
        ? 'is-offline'
        : '';

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button
          type="button"
          className="menu-toggle-btn"
          aria-label="Open navigation menu"
          aria-expanded={isSidebarOpen}
          aria-controls="app-sidebar"
          onClick={onToggleSidebar}
        >
          ☰
        </button>
        <div className="topbar-title-group">
          <h1 className="topbar-title">{title}</h1>
          <p className="topbar-subtitle">{subtitle}</p>
        </div>
      </div>

      <div className="topbar-actions">
        <span
          className={`api-status-badge ${statusClass}`.trim()}
          aria-live="polite"
        >
          <span className="api-status-dot" aria-hidden="true" />
          {getApiStatusLabel(apiStatus)}
        </span>

        <Button
          variant="secondary"
          disabled={isRefreshing}
          onClick={onRefresh}
        >
          {isRefreshing ? 'Refreshing...' : 'Refresh'}
        </Button>

        <Button variant="secondary" onClick={onOpenProjects}>
          Projects
        </Button>

        <Button variant="primary" onClick={onCreateTask}>
          + New Task
        </Button>
      </div>
    </header>
  );
}
