import { TASK_STATUS_LABELS } from '@ransora/shared';

/**
 * Phase 1 client foundation shell verifying React 19, Vite bundling, and
 * @ransora/shared consumption without prematurely building feature pages.
 */
export function App() {
  return (
    <main
      style={{
        maxWidth: '42rem',
        margin: '4rem auto',
        padding: '2rem',
        background: 'var(--bg-surface)',
        border: '1px solid var(--border-color)',
        borderRadius: 'var(--radius-md)',
        boxShadow: 'var(--shadow-sm)',
      }}
    >
      <h1 style={{ marginTop: 0 }}>Ransora DevTrace — Level 3</h1>
      <p style={{ color: 'var(--text-secondary)', marginBottom: 0 }}>
        Phase 1 workspace foundation initialized (canonical completion label:{' '}
        <strong>{TASK_STATUS_LABELS.done}</strong>).
      </p>
    </main>
  );
}

export default App;
