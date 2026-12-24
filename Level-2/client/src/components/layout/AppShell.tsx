import type { ReactNode } from 'react';

export interface AppShellProps {
  readonly sidebar: ReactNode;
  readonly topbar: ReactNode;
  readonly children: ReactNode;
}

/**
 * Top-level responsive application shell combining skip-link, dark navy
 * sidebar, sticky header, and main dashboard workspace.
 */
export function AppShell({ sidebar, topbar, children }: AppShellProps) {
  return (
    <>
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>
      <div className="app-shell">
        {sidebar}
        <div className="workspace-column">
          {topbar}
          <main id="main-content" className="main-content" tabIndex={-1}>
            {children}
          </main>
        </div>
      </div>
    </>
  );
}
