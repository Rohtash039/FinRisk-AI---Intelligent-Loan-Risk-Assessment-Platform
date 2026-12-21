import { useCallback, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { AlertCircle, Eye, EyeOff, Loader2 } from 'lucide-react';
import { AuthLayout } from '../components/auth';
import { GoogleSignInButton } from '../components/auth/GoogleSignInButton';
import { useAuth } from '../context/AuthContext';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { formatApiError } from '../services/apiClient';

export function LoginPage() {
  useDocumentTitle('Sign In');

  const { login, loginWithGoogle, isAuthenticated, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  // Always land on the Dashboard after login regardless of previously visited route.
  const redirectTo = '/';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});

  const handleGoogleCredential = useCallback(
    async (credential) => {
      setError('');
      await loginWithGoogle(credential);
      navigate(redirectTo, { replace: true });
    },
    [loginWithGoogle, navigate, redirectTo]
  );

  if (!authLoading && isAuthenticated) {
    return <Navigate to={redirectTo} replace />;
  }

  const validate = () => {
    const nextErrors = {};
    if (!email.trim()) {
      nextErrors.email = 'Email address is required.';
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) {
      nextErrors.email = 'Enter a valid email address.';
    }
    if (!password) {
      nextErrors.password = 'Password is required.';
    }
    setFieldErrors(nextErrors);
    return Object.keys(nextErrors).length === 0;
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError('');

    if (!validate()) {
      return;
    }

    setSubmitting(true);
    try {
      await login({ email: email.trim(), password });
      navigate(redirectTo, { replace: true });
    } catch (err) {
      const apiDetails = err?.response?.data?.error?.details;
      if (apiDetails && typeof apiDetails === 'object') {
        setFieldErrors(apiDetails);
      }
      setError(formatApiError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthLayout
      title="Welcome back."
      subtitle="Make informed lending decisions with clarity. Sign in to continue to your financial intelligence workspace."
      footer={
        <>
          New to FinRisk AI?{' '}
          <Link
            to="/register"
            className="font-medium text-[#2864D7] transition-colors hover:text-[#1F51B3]"
          >
            Create an account
          </Link>
        </>
      }
    >
      <div className="space-y-3">
        <GoogleSignInButton
          onCredential={handleGoogleCredential}
          onError={setError}
          disabled={submitting}
          label="Sign in with Google"
        />

        <div className="flex items-center gap-3">
          <span className="h-px flex-1 bg-[#E7E5E0]" />
          <span className="text-[11px] font-medium text-[#8E939B]">or</span>
          <span className="h-px flex-1 bg-[#E7E5E0]" />
        </div>

        <form onSubmit={handleSubmit} noValidate className="space-y-3">
          {error ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-risk-high-border bg-risk-high-bg/80 px-3 py-2 text-[11.5px] text-risk-high"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              <span>{error}</span>
            </div>
          ) : null}

          <div>
            <label
              htmlFor="login-email"
              className="mb-1 block text-[12px] font-medium text-[#172033]"
            >
              Work Email
            </label>
            <input
              id="login-email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                if (fieldErrors.email) setFieldErrors((prev) => ({ ...prev, email: '' }));
              }}
              placeholder="analyst@company.com"
              className={`h-9 w-full rounded-lg border bg-white px-3 text-[13px] text-[#172033] placeholder:text-[#9AA0A8] transition-colors focus:outline-none focus:ring-2 focus:ring-[#2864D7]/15 ${
                fieldErrors.email
                  ? 'border-risk-high focus:border-risk-high focus:ring-risk-high/15'
                  : 'border-[#E7E5E0] focus:border-[#2864D7]'
              }`}
            />
            {fieldErrors.email ? (
              <p className="mt-1 text-[11px] text-risk-high">{fieldErrors.email}</p>
            ) : null}
          </div>

          <div>
            <label
              htmlFor="login-password"
              className="mb-1 block text-[12px] font-medium text-[#172033]"
            >
              Password
            </label>
            <div className="relative">
              <input
                id="login-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                  if (fieldErrors.password) setFieldErrors((prev) => ({ ...prev, password: '' }));
                }}
                placeholder="Enter your password"
                className={`h-9 w-full rounded-lg border bg-white pl-3 pr-10 text-[13px] text-[#172033] placeholder:text-[#9AA0A8] transition-colors focus:outline-none focus:ring-2 focus:ring-[#2864D7]/15 ${
                  fieldErrors.password
                    ? 'border-risk-high focus:border-risk-high focus:ring-risk-high/15'
                    : 'border-[#E7E5E0] focus:border-[#2864D7]'
                }`}
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-[#72777F] transition-colors hover:bg-[#F1F0EC] hover:text-[#172033]"
              >
                {showPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            </div>
            {fieldErrors.password ? (
              <p className="mt-1 text-[11px] text-risk-high">{fieldErrors.password}</p>
            ) : null}
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="mt-1 flex h-10 w-full items-center justify-center gap-2 rounded-full bg-[#2864D7] px-4 text-[13px] font-medium text-white shadow-[0_6px_16px_-6px_rgba(40,100,215,0.55)] transition-colors hover:bg-[#1F51B3] disabled:opacity-60"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Signing in...
              </>
            ) : (
              'Sign in'
            )}
          </button>
        </form>
      </div>
    </AuthLayout>
  );
}
