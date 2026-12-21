import { Link, Navigate, useLocation } from 'react-router-dom';
import { ShieldAlert } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { EmptyState, LoadingState } from '../common';

export function ProtectedRoute({ children, allowedRoles = null }) {
  const { user, loading, isAuthenticated } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas px-4">
        <div className="w-full max-w-sm">
          <LoadingState
            label="Verifying session..."
            description="Checking your authenticated workspace credentials."
          />
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  if (allowedRoles && !allowedRoles.includes(user?.role)) {
    return (
      <EmptyState
        icon={ShieldAlert}
        title="Access restricted"
        description="Your account role does not have permission to view this section. Contact an administrator if you require elevated access."
        meta={`Signed in as ${user?.role}`}
        action={
          <Link
            to="/"
            className="inline-flex items-center rounded-md bg-accent px-4 py-2 text-xs font-medium text-white shadow-card transition-colors hover:bg-accent-hover"
          >
            Return to Overview
          </Link>
        }
      />
    );
  }

  return children;
}
