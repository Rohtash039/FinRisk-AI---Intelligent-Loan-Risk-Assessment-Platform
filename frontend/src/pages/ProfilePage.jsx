import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LogOut, Mail, ShieldCheck, User, Calendar } from 'lucide-react';
import { PageHeader } from '../components/common';
import { useAuth } from '../context/AuthContext';
import { useDocumentTitle } from '../hooks/useDocumentTitle';

const formatDate = (value) => {
  if (!value) return '—';
  return new Date(value).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

export function ProfilePage() {
  useDocumentTitle('User Profile');

  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [signingOut, setSigningOut] = useState(false);

  const handleLogout = async () => {
    setSigningOut(true);
    try {
      await logout();
      navigate('/login', { replace: true });
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="User Profile"
        description="Authenticated account details loaded directly from MongoDB Atlas."
        actions={
          <button
            type="button"
            onClick={handleLogout}
            disabled={signingOut}
            className="inline-flex items-center gap-1.5 rounded-md border border-line-strong bg-surface px-3.5 py-2 text-xs font-medium text-ink shadow-card transition-colors hover:bg-canvas disabled:opacity-60"
          >
            <LogOut className="h-3.5 w-3.5" strokeWidth={1.75} />
            {signingOut ? 'Signing out...' : 'Sign Out'}
          </button>
        }
      />

      <div className="max-w-2xl rounded-lg border border-line bg-surface p-6 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-5">
          <div className="flex items-center gap-4">
            <span className="flex h-12 w-12 items-center justify-center rounded-lg bg-navy text-white">
              <User className="h-5 w-5" strokeWidth={1.75} />
            </span>
            <div>
              <h2 className="text-[17px] font-semibold text-ink">{user?.fullName}</h2>
              <p className="text-sm text-ink-secondary">{user?.email}</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="rounded border border-accent-border bg-accent-light px-2.5 py-1 text-xs font-medium capitalize text-accent">
              {user?.role}
            </span>
            <span
              className={`rounded border px-2.5 py-1 text-xs font-medium ${
                user?.isActive
                  ? 'border-risk-low-border bg-risk-low-bg text-risk-low'
                  : 'border-risk-high-border bg-risk-high-bg text-risk-high'
              }`}
            >
              {user?.isActive ? 'Active' : 'Inactive'}
            </span>
          </div>
        </div>

        <dl className="mt-5 grid gap-4 sm:grid-cols-2">
          <div className="rounded-md border border-line bg-canvas p-4">
            <dt className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
              <Mail className="h-3.5 w-3.5" strokeWidth={1.75} />
              Email Address
            </dt>
            <dd className="mt-1.5 break-all text-sm font-medium text-ink">{user?.email}</dd>
          </div>

          <div className="rounded-md border border-line bg-canvas p-4">
            <dt className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
              <ShieldCheck className="h-3.5 w-3.5" strokeWidth={1.75} />
              Access Role
            </dt>
            <dd className="mt-1.5 text-sm font-medium capitalize text-ink">{user?.role}</dd>
          </div>

          <div className="rounded-md border border-line bg-canvas p-4">
            <dt className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
              <Calendar className="h-3.5 w-3.5" strokeWidth={1.75} />
              Account Created
            </dt>
            <dd className="mt-1.5 text-sm font-medium tabular-nums text-ink">
              {formatDate(user?.createdAt)}
            </dd>
          </div>

          <div className="rounded-md border border-line bg-canvas p-4">
            <dt className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
              <Calendar className="h-3.5 w-3.5" strokeWidth={1.75} />
              Last Updated
            </dt>
            <dd className="mt-1.5 text-sm font-medium tabular-nums text-ink">
              {formatDate(user?.updatedAt)}
            </dd>
          </div>
        </dl>

        <p className="mt-5 text-xs text-ink-muted">
          Session secured via an HTTP-only JWT cookie. Tokens are never stored in browser
          localStorage or sessionStorage.
        </p>
      </div>
    </div>
  );
}
