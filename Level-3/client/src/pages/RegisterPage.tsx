import {
  USER_NAME_MAX_LENGTH,
  USER_NAME_MIN_LENGTH,
  USER_PASSWORD_MIN_LENGTH,
  validateRegisterInput,
} from '@ransora/shared';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { AlertBanner } from '../components/ui/AlertBanner';
import { Button } from '../components/ui/Button';
import { TextField } from '../components/ui/FormField';
import { useAuth } from '../context/AuthContext';
import { normalizeError } from '../lib/errors';

export function RegisterPage() {
  const { register } = useAuth();
  const navigate = useNavigate();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<readonly string[]>([]);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitError(null);
    setFieldErrors([]);

    if (password !== confirmPassword) {
      setFieldErrors(['Password and confirm password must match.']);
      return;
    }

    const validation = validateRegisterInput({ name, email, password });
    if (!validation.valid) {
      setFieldErrors(validation.errors);
      return;
    }

    setIsSubmitting(true);
    try {
      await register(validation.value);
      void navigate('/', { replace: true });
    } catch (error) {
      const normalized = normalizeError(error, 'Account registration failed.');
      setSubmitError(normalized.message);
      setFieldErrors(normalized.details);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <main className="auth-page">
      <section className="auth-card" aria-label="Create account">
        <div className="auth-brand">
          <span className="brand-badge" aria-hidden="true">
            DT
          </span>
          <div>
            <h1 className="page-header-title">Create your account</h1>
            <p className="page-header-description">
              New accounts start with standard member access.
            </p>
          </div>
        </div>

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
            label="Full name"
            type="text"
            autoComplete="name"
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
            hint={`${USER_NAME_MIN_LENGTH}–${USER_NAME_MAX_LENGTH} characters`}
            placeholder="Alex Rivera"
          />

          <TextField
            label="Email address"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="alex@company.com"
          />

          <TextField
            label="Password"
            type="password"
            autoComplete="new-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            hint={`Minimum ${USER_PASSWORD_MIN_LENGTH} characters`}
            placeholder="Choose a strong password"
          />

          <TextField
            label="Confirm password"
            type="password"
            autoComplete="new-password"
            required
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
            placeholder="Repeat your password"
          />

          <Button type="submit" fullWidth disabled={isSubmitting}>
            {isSubmitting ? 'Creating account...' : 'Create account'}
          </Button>
        </form>

        <p className="form-hint">
          Already have an account? <Link to="/login">Sign in</Link>
        </p>
      </section>
    </main>
  );
}
