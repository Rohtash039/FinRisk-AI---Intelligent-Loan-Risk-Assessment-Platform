import { useCallback, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { AlertCircle, Check, Eye, EyeOff, Loader2 } from 'lucide-react';
import { AuthLayout } from '../components/auth';
import { GoogleSignInButton } from '../components/auth/GoogleSignInButton';
import { useAuth } from '../context/AuthContext';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { formatApiError } from '../services/apiClient';

const PASSWORD_RULES = [
  { id: 'len', label: '8+ characters', test: (v) => v.length >= 8 },
  { id: 'lower', label: 'Lowercase letter', test: (v) => /[a-z]/.test(v) },
  { id: 'upper', label: 'Uppercase letter', test: (v) => /[A-Z]/.test(v) },
  { id: 'num', label: 'One number', test: (v) => /\d/.test(v) },
  { id: 'sym', label: 'Special character', test: (v) => /[^A-Za-z0-9]/.test(v) },
];

export function RegisterPage() {
  useDocumentTitle('Create Account');

  const { register, loginWithGoogle, isAuthenticated, loading: authLoading } = useAuth();
  const navigate = useNavigate();

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});

  const handleGoogleCredential = useCallback(
    async (credential) => {
      setError('');
      await loginWithGoogle(credential);
      navigate('/', { replace: true });
    },
    [loginWithGoogle, navigate]
  );

  if (!authLoading && isAuthenticated) {
    return <Navigate to="/" replace />;
  }

  const validate = () => {
    const nextErrors = {};
    if (fullName.trim().length < 2) {
      nextErrors.fullName = 'Full name must be at least 2 characters.';
    }
    if (!email.trim()) {
      nextErrors.email = 'Email address is required.';
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) {
      nextErrors.email = 'Enter a valid email address.';
    }
    const failingRule = PASSWORD_RULES.find((rule) => !rule.test(password));
    if (failingRule) {
      nextErrors.password = `Missing: ${failingRule.label.toLowerCase()}.`;
    }
    if (confirmPassword !== password) {
      nextErrors.confirmPassword = 'Passwords do not match.';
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
      await register({
        fullName: fullName.trim(),
        email: email.trim(),
        password,
      });
      navigate('/', { replace: true });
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
      title="Create your workspace."
      subtitle="Get started with explainable credit risk assessment and financial intelligence."
      footer={
        <>
          Already have an account?{' '}
          <Link
            to="/login"
            className="font-medium text-[#2864D7] transition-colors hover:text-[#1F51B3]"
          >
            Sign in
          </Link>
        </>
      }
    >
      <div className="space-y-2.5">
        <GoogleSignInButton
          onCredential={handleGoogleCredential}
          onError={setError}
          disabled={submitting}
          label="Continue with Google"
        />

        <div className="flex items-center gap-3">
          <span className="h-px flex-1 bg-[#E7E5E0]" />
          <span className="text-[11px] font-medium text-[#8E939B]">or</span>
          <span className="h-px flex-1 bg-[#E7E5E0]" />
        </div>

        <form onSubmit={handleSubmit} noValidate className="space-y-2">
          {error ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-risk-high-border bg-risk-high-bg/80 px-3 py-1.5 text-[11px] text-risk-high"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              <span>{error}</span>
            </div>
          ) : null}

          <div>
            <label
              htmlFor="register-name"
              className="mb-1 block text-[11.5px] font-medium text-[#172033]"
            >
              Full Name
            </label>
            <input
              id="register-name"
              type="text"
              autoComplete="name"
              value={fullName}
              onChange={(event) => {
                setFullName(event.target.value);
                if (fieldErrors.fullName) setFieldErrors((prev) => ({ ...prev, fullName: '' }));
              }}
              placeholder="Jordan Ellis"
              className={`h-9 w-full rounded-lg border bg-white px-3 text-[12.5px] text-[#172033] placeholder:text-[#9AA0A8] transition-colors focus:outline-none focus:ring-2 focus:ring-[#2864D7]/15 ${
                fieldErrors.fullName
                  ? 'border-risk-high focus:border-risk-high focus:ring-risk-high/15'
                  : 'border-[#E7E5E0] focus:border-[#2864D7]'
              }`}
            />
            {fieldErrors.fullName ? (
              <p className="mt-0.5 text-[10.5px] text-risk-high">{fieldErrors.fullName}</p>
            ) : null}
          </div>

          <div>
            <label
              htmlFor="register-email"
              className="mb-1 block text-[11.5px] font-medium text-[#172033]"
            >
              Work Email
            </label>
            <input
              id="register-email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                if (fieldErrors.email) setFieldErrors((prev) => ({ ...prev, email: '' }));
              }}
              placeholder="analyst@company.com"
              className={`h-9 w-full rounded-lg border bg-white px-3 text-[12.5px] text-[#172033] placeholder:text-[#9AA0A8] transition-colors focus:outline-none focus:ring-2 focus:ring-[#2864D7]/15 ${
                fieldErrors.email
                  ? 'border-risk-high focus:border-risk-high focus:ring-risk-high/15'
                  : 'border-[#E7E5E0] focus:border-[#2864D7]'
              }`}
            />
            {fieldErrors.email ? (
              <p className="mt-0.5 text-[10.5px] text-risk-high">{fieldErrors.email}</p>
            ) : null}
          </div>

          <div>
            <label
              htmlFor="register-password"
              className="mb-1 block text-[11.5px] font-medium text-[#172033]"
            >
              Password
            </label>
            <div className="relative">
              <input
                id="register-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                  if (fieldErrors.password) setFieldErrors((prev) => ({ ...prev, password: '' }));
                }}
                placeholder="Create a strong password"
                className={`h-9 w-full rounded-lg border bg-white pl-3 pr-10 text-[12.5px] text-[#172033] placeholder:text-[#9AA0A8] transition-colors focus:outline-none focus:ring-2 focus:ring-[#2864D7]/15 ${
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
              <p className="mt-0.5 text-[10.5px] text-risk-high">{fieldErrors.password}</p>
            ) : null}

            <ul className="mt-1.5 grid grid-cols-2 gap-x-2 gap-y-0.5 sm:grid-cols-3">
              {PASSWORD_RULES.map((rule) => {
                const met = rule.test(password);
                return (
                  <li
                    key={rule.id}
                    className={`flex items-center gap-1 text-[10px] ${
                      met ? 'text-[#4B9B91]' : 'text-[#72777F]'
                    }`}
                  >
                    <Check
                      className={`h-2.5 w-2.5 shrink-0 ${met ? 'opacity-100' : 'opacity-35'}`}
                      strokeWidth={2.5}
                    />
                    <span className="truncate">{rule.label}</span>
                  </li>
                );
              })}
            </ul>
          </div>

          <div>
            <label
              htmlFor="register-confirm"
              className="mb-1 block text-[11.5px] font-medium text-[#172033]"
            >
              Confirm Password
            </label>
            <input
              id="register-confirm"
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(event) => {
                setConfirmPassword(event.target.value);
                if (fieldErrors.confirmPassword) {
                  setFieldErrors((prev) => ({ ...prev, confirmPassword: '' }));
                }
              }}
              placeholder="Re-enter your password"
              className={`h-9 w-full rounded-lg border bg-white px-3 text-[12.5px] text-[#172033] placeholder:text-[#9AA0A8] transition-colors focus:outline-none focus:ring-2 focus:ring-[#2864D7]/15 ${
                fieldErrors.confirmPassword
                  ? 'border-risk-high focus:border-risk-high focus:ring-risk-high/15'
                  : 'border-[#E7E5E0] focus:border-[#2864D7]'
              }`}
            />
            {fieldErrors.confirmPassword ? (
              <p className="mt-0.5 text-[10.5px] text-risk-high">{fieldErrors.confirmPassword}</p>
            ) : null}
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="mt-1 flex h-9 w-full items-center justify-center gap-2 rounded-full bg-[#2864D7] px-4 text-[13px] font-medium text-white shadow-[0_6px_16px_-6px_rgba(40,100,215,0.55)] transition-colors hover:bg-[#1F51B3] disabled:opacity-60"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Creating account...
              </>
            ) : (
              'Create Account'
            )}
          </button>
        </form>
      </div>
    </AuthLayout>
  );
}
