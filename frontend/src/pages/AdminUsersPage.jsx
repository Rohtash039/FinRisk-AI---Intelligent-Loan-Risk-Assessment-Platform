import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, RefreshCw } from 'lucide-react';
import { DataTable, ErrorState, PageHeader } from '../components/common';
import { useAuth } from '../context/AuthContext';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { formatApiError } from '../services/apiClient';
import { listUsersRequest, updateUserStatusRequest } from '../services/userService';

export function AdminUsersPage() {
  useDocumentTitle('User Management');
  const { user: currentUser } = useAuth();

  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [updatingId, setUpdatingId] = useState(null);
  const [roleFilter, setRoleFilter] = useState('');

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = roleFilter ? { role: roleFilter } : {};
      const data = await listUsersRequest(params);
      setUsers(data);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  }, [roleFilter]);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  const handleToggleStatus = async (targetUser) => {
    setError('');
    setFeedback('');
    setUpdatingId(targetUser.id);

    try {
      const updated = await updateUserStatusRequest(targetUser.id, !targetUser.isActive);
      setUsers((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      setFeedback(
        `${updated.fullName} is now ${updated.isActive ? 'active' : 'inactive'}.`
      );
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setUpdatingId(null);
    }
  };

  const columns = [
    {
      key: 'fullName',
      header: 'Full Name',
      cellClassName: 'font-medium text-ink',
    },
    {
      key: 'email',
      header: 'Email',
      cellClassName: 'text-ink-secondary',
    },
    {
      key: 'role',
      header: 'Role',
      render: (row) => (
        <span className="inline-flex rounded border border-line bg-canvas px-2 py-0.5 text-xs font-medium capitalize text-ink">
          {row.role}
        </span>
      ),
    },
    {
      key: 'isActive',
      header: 'Status',
      render: (row) => (
        <span
          className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-xs font-medium ${
            row.isActive
              ? 'border-risk-low-border bg-risk-low-bg text-risk-low'
              : 'border-risk-high-border bg-risk-high-bg text-risk-high'
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              row.isActive ? 'bg-risk-low' : 'bg-risk-high'
            }`}
          />
          {row.isActive ? 'Active' : 'Inactive'}
        </span>
      ),
    },
    {
      key: 'createdAt',
      header: 'Created',
      cellClassName: 'tabular-nums text-xs text-ink-muted',
      render: (row) =>
        row.createdAt ? new Date(row.createdAt).toLocaleDateString() : '—',
    },
    {
      key: 'actions',
      header: 'Action',
      align: 'right',
      render: (row) => {
        const isSelf = row.id === currentUser?.id;
        const busy = updatingId === row.id;

        if (isSelf) {
          return <span className="text-xs text-ink-muted">Current session</span>;
        }

        return (
          <button
            type="button"
            disabled={busy}
            onClick={() => handleToggleStatus(row)}
            className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-60 ${
              row.isActive
                ? 'border-risk-high-border bg-surface text-risk-high hover:bg-risk-high-bg'
                : 'border-risk-low-border bg-surface text-risk-low hover:bg-risk-low-bg'
            }`}
          >
            {busy ? 'Updating...' : row.isActive ? 'Deactivate' : 'Activate'}
          </button>
        );
      },
    },
  ];

  return (
    <div>
      <PageHeader
        title="User Management"
        description="Administrative control over workspace accounts and active status."
        badge={
          <span className="rounded border border-accent-border bg-accent-light px-2 py-0.5 text-[11px] font-medium text-accent">
            Admin Only
          </span>
        }
        actions={
          <div className="flex items-center gap-2">
            <select
              value={roleFilter}
              onChange={(event) => setRoleFilter(event.target.value)}
              aria-label="Filter by role"
              className="h-9 rounded-md border border-line-strong bg-surface px-2.5 text-xs text-ink shadow-card focus:border-accent focus:outline-none"
            >
              <option value="">All roles</option>
              <option value="analyst">Analyst</option>
              <option value="admin">Admin</option>
            </select>
            <button
              type="button"
              onClick={loadUsers}
              disabled={loading}
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-line-strong bg-surface px-3 text-xs font-medium text-ink shadow-card transition-colors hover:bg-canvas disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        }
      />

      {feedback ? (
        <div
          role="status"
          className="mb-4 flex items-center gap-2 rounded-lg border border-risk-low-border bg-risk-low-bg px-4 py-2.5 text-xs font-medium text-risk-low"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{feedback}</span>
        </div>
      ) : null}

      {error ? (
        <div className="mb-4">
          <ErrorState title="Could not update user list" message={error} onRetry={loadUsers} compact />
        </div>
      ) : null}

      <DataTable
        columns={columns}
        data={users}
        rowKey="id"
        loading={loading}
        emptyTitle="No users found"
        emptyDescription="No accounts match the selected role filter."
      />
    </div>
  );
}
