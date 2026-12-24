import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';

import { GuestOnlyRoute, ProtectedRoute, RoleRoute } from './app/RouteGuards';
import { LoadingState } from './components/ui/LoadingState';
import { AuthProvider, type AuthProviderProps } from './context/AuthContext';
import { RealtimeProvider, type RealtimeProviderProps } from './context/RealtimeContext';
import { AppLayout } from './layouts/AppLayout';
import { DashboardPage } from './pages/DashboardPage';
import { LoginPage } from './pages/LoginPage';
import { ProjectsPage } from './pages/ProjectsPage';

const RegisterPage = lazy(async () => {
  const mod = await import('./pages/RegisterPage');
  return { default: mod.RegisterPage };
});

const ProjectDetailPage = lazy(async () => {
  const mod = await import('./pages/ProjectDetailPage');
  return { default: mod.ProjectDetailPage };
});

const TasksPage = lazy(async () => {
  const mod = await import('./pages/TasksPage');
  return { default: mod.TasksPage };
});

const NotificationsPage = lazy(async () => {
  const mod = await import('./pages/NotificationsPage');
  return { default: mod.NotificationsPage };
});

const ProfilePage = lazy(async () => {
  const mod = await import('./pages/ProfilePage');
  return { default: mod.ProfilePage };
});

const AdminPage = lazy(async () => {
  const mod = await import('./pages/AdminPage');
  return { default: mod.AdminPage };
});

function RouteFallback() {
  return <LoadingState label="Loading view..." />;
}

export function AppRoutes() {
  return (
    <Suspense fallback={<RouteFallback />}>
      <Routes>
        <Route element={<GuestOnlyRoute />}>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
        </Route>

        <Route element={<ProtectedRoute />}>
          <Route element={<AppLayout />}>
            <Route index element={<DashboardPage />} />
            <Route path="/projects" element={<ProjectsPage />} />
            <Route path="/projects/:id" element={<ProjectDetailPage />} />
            <Route path="/tasks" element={<TasksPage />} />
            <Route path="/notifications" element={<NotificationsPage />} />
            <Route path="/profile" element={<ProfilePage />} />

            <Route element={<RoleRoute allowedRoles={['super_admin', 'admin']} />}>
              <Route path="/admin" element={<AdminPage />} />
            </Route>
          </Route>
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}

export function AppProviders({
  children,
  authProps,
  realtimeProps,
}: {
  readonly children: React.ReactNode;
  readonly authProps?: Omit<AuthProviderProps, 'children'>;
  readonly realtimeProps?: Omit<RealtimeProviderProps, 'children'>;
}) {
  return (
    <AuthProvider {...authProps}>
      <RealtimeProvider {...realtimeProps}>{children}</RealtimeProvider>
    </AuthProvider>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AppProviders>
        <AppRoutes />
      </AppProviders>
    </BrowserRouter>
  );
}
