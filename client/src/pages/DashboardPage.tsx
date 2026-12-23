import type { Project, Task, TaskSummary } from '@ransora/shared';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { AlertBanner } from '../components/ui/AlertBanner';
import {
  ProjectRoleBadge,
  ProjectStatusBadge,
  TaskPriorityBadge,
  TaskStatusBadge,
} from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadingState } from '../components/ui/LoadingState';
import { useAuth } from '../context/AuthContext';
import { useRealtime } from '../context/RealtimeContext';
import { isAbortError, normalizeError } from '../lib/errors';
import { projectsApi } from '../services/projectsApi';
import { tasksApi } from '../services/tasksApi';
import { formatDate, formatTimestamp } from '../utils/formatters';

interface DashboardSnapshot {
  readonly projects: readonly Project[];
  readonly summary: TaskSummary;
  readonly assignedTasks: readonly Task[];
  readonly assignedTotal: number;
}

const EMPTY_SUMMARY: TaskSummary = {
  total: 0,
  todo: 0,
  inProgress: 0,
  inReview: 0,
  done: 0,
};

export function DashboardPage() {
  const { user } = useAuth();
  const { notifications, unreadCount, markNotificationRead } = useRealtime();

  const [snapshot, setSnapshot] = useState<DashboardSnapshot>({
    projects: [],
    summary: EMPTY_SUMMARY,
    assignedTasks: [],
    assignedTotal: 0,
  });
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const loadDashboard = useCallback(
    async (signal?: AbortSignal) => {
      if (!user) {
        return;
      }

      setIsLoading(true);
      setErrorMessage(null);

      try {
        const [projectsRes, summaryRes, assignedRes] = await Promise.all([
          projectsApi.listProjects(undefined, signal),
          tasksApi.getTaskSummary(undefined, signal),
          tasksApi.listTasks({ assigneeId: user.id, limit: 5, page: 1 }, signal),
        ]);

        setSnapshot({
          projects: projectsRes.items,
          summary: summaryRes,
          assignedTasks: assignedRes.items,
          assignedTotal: assignedRes.meta.total,
        });
      } catch (error) {
        if (isAbortError(error)) {
          return;
        }
        setErrorMessage(
          normalizeError(error, 'Failed to load dashboard overview.').message,
        );
      } finally {
        setIsLoading(false);
      }
    },
    [user],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadDashboard(controller.signal);
    return () => {
      controller.abort();
    };
  }, [loadDashboard]);

  const recentUnread = notifications.filter((item) => item.readAt === null).slice(0, 5);

  return (
    <div className="form-stack">
      <div className="page-header">
        <div>
          <h1 className="page-header-title">
            Welcome back{user ? `, ${user.name}` : ''}
          </h1>
          <p className="page-header-description">
            Real-time overview across your authorized engineering projects and tasks.
          </p>
        </div>
        <div className="page-header-actions">
          <Button
            variant="secondary"
            size="sm"
            disabled={isLoading}
            onClick={() => {
              void loadDashboard();
            }}
          >
            Refresh
          </Button>
          <Link to="/projects" className="btn btn-primary btn-sm">
            Manage Projects
          </Link>
        </div>
      </div>

      {errorMessage ? (
        <AlertBanner
          tone="danger"
          message={errorMessage}
          onRetry={() => {
            void loadDashboard();
          }}
        />
      ) : null}

      <section className="stats-grid" aria-label="Workspace metrics">
        <div className="stat-card">
          <span className="stat-card-label">Projects</span>
          <span className="stat-card-value">{snapshot.projects.length}</span>
          <span className="stat-card-hint">Authorized memberships</span>
        </div>

        <div className="stat-card">
          <span className="stat-card-label">Total Tasks</span>
          <span className="stat-card-value">{snapshot.summary.total}</span>
          <span className="stat-card-hint">Across accessible projects</span>
        </div>

        <div className="stat-card">
          <span className="stat-card-label">In Progress</span>
          <span className="stat-card-value">{snapshot.summary.inProgress}</span>
          <span className="stat-card-hint">{snapshot.summary.inReview} in review</span>
        </div>

        <div className="stat-card">
          <span className="stat-card-label">Completed</span>
          <span className="stat-card-value">{snapshot.summary.done}</span>
          <span className="stat-card-hint">{snapshot.summary.todo} to do</span>
        </div>

        <div className="stat-card">
          <span className="stat-card-label">Assigned to Me</span>
          <span className="stat-card-value">{snapshot.assignedTotal}</span>
          <span className="stat-card-hint">Relational assignee tracking</span>
        </div>

        <div className="stat-card">
          <span className="stat-card-label">Unread Alerts</span>
          <span className="stat-card-value">{unreadCount}</span>
          <span className="stat-card-hint">Synced via Socket.IO</span>
        </div>
      </section>

      {isLoading ? (
        <Card>
          <LoadingState label="Loading dashboard metrics..." />
        </Card>
      ) : null}

      {!isLoading && snapshot.projects.length === 0 ? (
        <EmptyState
          title="No projects yet"
          description="Create your first project or ask a project owner to invite you as an editor or viewer."
          action={
            <Link to="/projects" className="btn btn-primary">
              Go to Projects
            </Link>
          }
        />
      ) : null}

      {!isLoading && snapshot.projects.length > 0 ? (
        <>
          <Card
            title="Accessible Projects"
            subtitle="Projects you own or collaborate on"
            actions={
              <Link to="/projects" className="btn btn-secondary btn-sm">
                View All Projects
              </Link>
            }
          >
            <div className="cards-grid">
              {snapshot.projects.slice(0, 6).map((project) => (
                <article key={project.id} className="list-row">
                  <div className="form-stack" style={{ gap: '0.45rem', width: '100%' }}>
                    <div className="card-header">
                      <Link
                        to={`/projects/${project.id}`}
                        className="card-title"
                        style={{ textDecoration: 'none' }}
                      >
                        {project.name}
                      </Link>
                      <ProjectRoleBadge role={project.currentUserRole} />
                    </div>
                    <p className="form-hint">
                      {project.description || 'No project summary provided.'}
                    </p>
                    <div className="meta-inline">
                      <ProjectStatusBadge status={project.status} />
                      <span>
                        {project.completedTaskCount}/{project.taskCount} Completed
                      </span>
                      <span>
                        {project.memberCount} member{project.memberCount === 1 ? '' : 's'}
                      </span>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </Card>

          <div className="two-col-grid">
            <Card
              title="Tasks Assigned to Me"
              subtitle="Up to 5 recent tasks assigned to your account"
              actions={
                <Link to="/tasks" className="btn btn-secondary btn-sm">
                  Open Task Board
                </Link>
              }
            >
              {snapshot.assignedTasks.length === 0 ? (
                <EmptyState
                  title="Nothing assigned"
                  description="Tasks assigned to you across accessible projects will appear here."
                />
              ) : (
                <div className="item-list">
                  {snapshot.assignedTasks.map((task) => (
                    <div key={task.id} className="list-row">
                      <div>
                        <strong>{task.title}</strong>
                        <div className="meta-inline">
                          <span>{task.projectName}</span>
                          <span>Due: {formatDate(task.dueDate)}</span>
                        </div>
                      </div>
                      <div className="meta-inline">
                        <TaskPriorityBadge priority={task.priority} />
                        <TaskStatusBadge status={task.status} />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card
              title="Recent Unread Notifications"
              subtitle="Delivered over persistent inbox & live Socket.IO channel"
              actions={
                <Link to="/notifications" className="btn btn-secondary btn-sm">
                  Open Inbox
                </Link>
              }
            >
              {recentUnread.length === 0 ? (
                <EmptyState
                  title="All caught up"
                  description="You have no unread notifications right now."
                />
              ) : (
                <div className="item-list">
                  {recentUnread.map((notification) => (
                    <div key={notification.id} className="list-row is-unread">
                      <div>
                        <p className="alert-message">{notification.message}</p>
                        <div className="meta-inline">
                          {notification.projectName ? (
                            <span>{notification.projectName}</span>
                          ) : null}
                          <span>{formatTimestamp(notification.createdAt)}</span>
                        </div>
                      </div>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          void markNotificationRead(notification.id);
                        }}
                      >
                        Mark Read
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </>
      ) : null}
    </div>
  );
}
