import { validateLoginInput } from '@ransora/shared';
import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';

import { AlertBanner } from '../components/ui/AlertBanner';
import { Button } from '../components/ui/Button';
import { TextField } from '../components/ui/FormField';
import { useAuth } from '../context/AuthContext';
import { normalizeError } from '../lib/errors';
import { resolveSafeRedirect } from '../lib/navigation';

export function LoginPage() {
  const { login, sessionMessage, clearSessionMessage } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<readonly string[]>([]);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    clearSessionMessage();
    setSubmitError(null);
    setFieldErrors([]);

    const validation = validateLoginInput({ email, password });
    if (!validation.valid) {
      setFieldErrors(validation.errors);
      return;
    }

    setIsSubmitting(true);
    try {
      await login(validation.value);
      const target = resolveSafeRedirect(location.state);
      void navigate(target, { replace: true });
    } catch (error) {
      const normalized = normalizeError(error, 'Sign in failed.');
      setSubmitError(normalized.message);
      setFieldErrors(normalized.details);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <main className="auth-page">
      <section className="auth-card" aria-label="Sign in">
        <div className="auth-brand">
          <span className="brand-badge" aria-hidden="true">
            DT
          </span>
          <div>
            <h1 className="page-header-title">Sign in to Ransora DevTrace</h1>
            <p className="page-header-description">
              Collaborate across shared projects, tasks, and live alerts.
            </p>
          </div>
        </div>

        {sessionMessage ? (
          <AlertBanner
            tone="info"
            message={sessionMessage}
            onDismiss={clearSessionMessage}
          />
        ) : null}

        {submitError || fieldErrors.length > 0 ? (
          <AlertBanner
            tone="danger"
            message={submitError ?? 'Please review the validation errors below.'}
            details={fieldErrors}
          />
        ) : null}

        <form
          className="form-stack"
          noValidate
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
        >
          <TextField
            label="Email address"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="developer@company.com"
          />

          <TextField
            label="Password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder="Enter your password"
          />

          <Button type="submit" fullWidth disabled={isSubmitting}>
            {isSubmitting ? 'Signing in...' : 'Sign in'}
          </Button>
        </form>

        <p className="form-hint">
          Need a workspace account? <Link to="/register">Create an account</Link>
        </p>
      </section>
    </main>
  );
}
