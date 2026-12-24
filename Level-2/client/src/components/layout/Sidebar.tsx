import { useEffect } from 'react';
import {
  TASK_STATUS_LABELS,
  type Project,
  type TaskStatus,
  type TaskSummary,
} from '@ransora/shared';

export type SidebarStatusFilter = 'all' | TaskStatus;

export interface SidebarProps {
  readonly isOpen: boolean;
  readonly activeStatus: SidebarStatusFilter;
  readonly activeProjectId: number | null;
  readonly summary: TaskSummary;
  readonly projects: readonly Project[];
  readonly onSelectStatus: (status: SidebarStatusFilter) => void;
  readonly onSelectProject: (projectId: number | null) => void;
  readonly onManageProjects: () => void;
  readonly onCloseDrawer: () => void;
}

interface StatusNavDefinition {
  readonly value: SidebarStatusFilter;
  readonly label: string;
  readonly getCount: (summary: TaskSummary) => number;
}

const STATUS_NAV_ITEMS: readonly StatusNavDefinition[] = [
  { value: 'all', label: 'All Tasks', getCount: (s) => s.total },
  { value: 'todo', label: TASK_STATUS_LABELS.todo, getCount: (s) => s.todo },
  {
    value: 'in-progress',
    label: TASK_STATUS_LABELS['in-progress'],
    getCount: (s) => s.inProgress,
  },
  {
    value: 'in-review',
    label: TASK_STATUS_LABELS['in-review'],
    getCount: (s) => s.inReview,
  },
  {
    value: 'done',
    label: TASK_STATUS_LABELS.done,
    getCount: (s) => s.done,
  },
];

/**
 * Sticky dark navy sidebar preserving Level 1's status counters and adding
 * relational project navigation with mobile off-canvas drawer support.
 */
export function Sidebar({
  isOpen,
  activeStatus,
  activeProjectId,
  summary,
  projects,
  onSelectStatus,
  onSelectProject,
  onManageProjects,
  onCloseDrawer,
}: SidebarProps) {
  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        onCloseDrawer();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onCloseDrawer]);

  return (
    <>
      <div
        className={`sidebar-backdrop ${isOpen ? 'is-open' : ''}`.trim()}
        aria-hidden="true"
        onClick={onCloseDrawer}
      />

      <aside
        id="app-sidebar"
        aria-label="Workspace navigation"
        className={`sidebar ${isOpen ? 'is-open' : ''}`.trim()}
      >
        <div className="sidebar-header">
          <div className="brand-mark">
            <span className="brand-badge" aria-hidden="true">
              RD
            </span>
            <div>
              <p className="brand-title">Ransora DevTrace</p>
              <p className="brand-subtitle">Level 2 Workspace</p>
            </div>
          </div>
          <button
            type="button"
            className="sidebar-close-btn"
            aria-label="Close navigation menu"
            onClick={onCloseDrawer}
          >
            ✕
          </button>
        </div>

        <nav className="sidebar-section" aria-label="Task status views">
          <h2 className="sidebar-section-title">Task Views</h2>
          <ul className="sidebar-nav-list">
            {STATUS_NAV_ITEMS.map((item) => {
              const isActive = activeStatus === item.value;
              return (
                <li key={item.value}>
                  <button
                    type="button"
                    aria-pressed={isActive}
                    className={`sidebar-nav-btn ${isActive ? 'is-active' : ''}`.trim()}
                    onClick={() => {
                      onSelectStatus(item.value);
                      onCloseDrawer();
                    }}
                  >
                    <span className="sidebar-nav-label">{item.label}</span>
                    <span className="sidebar-count">{item.getCount(summary)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>

        <nav className="sidebar-section" aria-label="Projects">
          <div className="sidebar-section-header">
            <h2 className="sidebar-section-title">Projects</h2>
            <button
              type="button"
              className="sidebar-link-btn"
              onClick={() => {
                onManageProjects();
                onCloseDrawer();
              }}
            >
              Manage
            </button>
          </div>

          <ul className="sidebar-nav-list">
            <li>
              <button
                type="button"
                aria-pressed={activeProjectId === null}
                className={`sidebar-nav-btn ${
                  activeProjectId === null ? 'is-active' : ''
                }`.trim()}
                onClick={() => {
                  onSelectProject(null);
                  onCloseDrawer();
                }}
              >
                <span className="sidebar-nav-label">All Projects</span>
                <span className="sidebar-count">{projects.length}</span>
              </button>
            </li>

            {projects.map((project) => {
              const isSelected = activeProjectId === project.id;
              return (
                <li key={project.id}>
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    className={`sidebar-nav-btn ${isSelected ? 'is-active' : ''}`.trim()}
                    onClick={() => {
                      onSelectProject(project.id);
                      onCloseDrawer();
                    }}
                  >
                    <span className="sidebar-nav-label">{project.name}</span>
                    <span className="sidebar-count">{project.taskCount}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>

        <footer className="sidebar-footer">
          <p>React + TypeScript + PostgreSQL 17</p>
        </footer>
      </aside>
    </>
  );
}
