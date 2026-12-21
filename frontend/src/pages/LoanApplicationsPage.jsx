import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  Pencil,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import {
  ConfirmDialog,
  DataTable,
  ErrorState,
  PageHeader,
  StatusBadge,
} from '../components/common';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { formatApiError } from '../services/apiClient';
import {
  deleteApplicationRequest,
  listApplicationsRequest,
} from '../services/applicationService';
import {
  APPLICATION_STATUS_OPTIONS,
  EMPLOYMENT_LABELS,
  LOAN_PURPOSE_OPTIONS,
  PURPOSE_LABELS,
  formatCurrency,
  formatDate,
} from '../utils/applicationConstants';

export function LoanApplicationsPage() {
  useDocumentTitle('Applications');

  const [searchParams, setSearchParams] = useSearchParams();
  const initialSearch = searchParams.get('search') || '';

  const [searchInput, setSearchInput] = useState(initialSearch);
  const [search, setSearch] = useState(initialSearch);
  const [status, setStatus] = useState(searchParams.get('status') || '');
  const [loanPurpose, setLoanPurpose] = useState(searchParams.get('loanPurpose') || '');
  const [sortBy, setSortBy] = useState('createdAt');
  const [sortOrder, setSortOrder] = useState('desc');
  const [page, setPage] = useState(1);

  const [applications, setApplications] = useState([]);
  const [pagination, setPagination] = useState({
    totalRecords: 0,
    currentPage: 1,
    totalPages: 1,
    limit: 10,
    hasNextPage: false,
    hasPrevPage: false,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  // Sync topbar search URL changes
  useEffect(() => {
    const paramSearch = searchParams.get('search') || '';
    if (paramSearch !== searchInput) {
      setSearchInput(paramSearch);
      setSearch(paramSearch);
      setPage(1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // Debounce search typing
  useEffect(() => {
    const timer = setTimeout(() => {
      if (searchInput.trim() !== search) {
        setSearch(searchInput.trim());
        setPage(1);
        const next = new URLSearchParams(searchParams);
        if (searchInput.trim()) {
          next.set('search', searchInput.trim());
        } else {
          next.delete('search');
        }
        setSearchParams(next, { replace: true });
      }
    }, 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchInput]);

  const loadApplications = useCallback(async () => {
    setLoading(true);
    setError('');

    try {
      const params = {
        page,
        limit: 10,
        sortBy,
        sortOrder,
      };
      if (search) params.search = search;
      if (status) params.status = status;
      if (loanPurpose) params.loanPurpose = loanPurpose;

      const result = await listApplicationsRequest(params);
      setApplications(result?.applications || []);
      if (result?.pagination) {
        setPagination(result.pagination);
      }
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  }, [page, search, status, loanPurpose, sortBy, sortOrder]);

  useEffect(() => {
    loadApplications();
  }, [loadApplications]);

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setError('');
    setFeedback('');

    try {
      await deleteApplicationRequest(deleteTarget.id);
      setFeedback(`Application ${deleteTarget.applicationId} deleted.`);
      setDeleteTarget(null);
      await loadApplications();
    } catch (err) {
      setError(formatApiError(err));
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  const resetFilters = () => {
    setSearchInput('');
    setSearch('');
    setStatus('');
    setLoanPurpose('');
    setSortBy('createdAt');
    setSortOrder('desc');
    setPage(1);
    setSearchParams({}, { replace: true });
  };

  const columns = [
    {
      key: 'applicationId',
      header: 'Application ID',
      cellClassName: 'font-mono text-xs font-semibold text-accent tabular-nums',
      render: (row) => (
        <Link to={`/applications/${row.id}`} className="hover:underline">
          {row.applicationId}
        </Link>
      ),
    },
    {
      key: 'applicant',
      header: 'Applicant Name',
      cellClassName: 'font-medium text-ink',
      render: (row) => (
        <Link to={`/applications/${row.id}`} className="hover:text-accent">
          {row.applicant.fullName}
        </Link>
      ),
    },
    {
      key: 'amount',
      header: 'Loan Amount',
      align: 'right',
      cellClassName: 'font-semibold tabular-nums text-ink',
      render: (row) => formatCurrency(row.loan.requestedLoanAmount),
    },
    {
      key: 'purpose',
      header: 'Loan Purpose',
      cellClassName: 'text-ink-secondary',
      render: (row) => PURPOSE_LABELS[row.loan.loanPurpose] || row.loan.loanPurpose,
    },
    {
      key: 'employment',
      header: 'Employment',
      cellClassName: 'text-ink-secondary',
      render: (row) =>
        EMPLOYMENT_LABELS[row.employment.employmentType] || row.employment.employmentType,
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => <StatusBadge status={row.status} />,
    },
    {
      key: 'createdAt',
      header: 'Submitted',
      align: 'right',
      cellClassName: 'tabular-nums text-xs text-ink-muted',
      render: (row) => formatDate(row.createdAt),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (row) => (
        <div className="inline-flex items-center justify-end gap-1">
          <Link
            to={`/applications/${row.id}`}
            title="View details"
            className="rounded-lg p-1.5 text-ink-secondary transition-colors hover:bg-subtle hover:text-accent"
          >
            <Eye className="h-4 w-4" />
          </Link>
          <Link
            to={`/applications/${row.id}/edit`}
            title="Edit application"
            className="rounded-lg p-1.5 text-ink-secondary transition-colors hover:bg-subtle hover:text-ink"
          >
            <Pencil className="h-4 w-4" />
          </Link>
          <button
            type="button"
            title="Delete application"
            onClick={() => setDeleteTarget(row)}
            className="rounded-lg p-1.5 text-ink-secondary transition-colors hover:bg-risk-high-bg hover:text-risk-high"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Loan Applications"
        description="Manage and track borrower applications throughout the loan review process."
        badge={
          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
            {pagination.totalRecords} total
          </span>
        }
        actions={
          <Link
            to="/applications/new"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover"
          >
            <Plus className="h-4 w-4" strokeWidth={2.2} />
            New Application
          </Link>
        }
      />

      {feedback ? (
        <div
          role="status"
          className="mb-4 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{feedback}</span>
        </div>
      ) : null}

      {error ? (
        <div className="mb-4">
          <ErrorState
            title="Unable to load applications"
            message={error}
            onRetry={loadApplications}
            compact
          />
        </div>
      ) : null}

      {/* Filter & Sort Toolbar */}
      <div className="mb-4 flex flex-col gap-3 rounded-2xl border border-line bg-surface p-3.5 shadow-card lg:flex-row lg:items-center lg:justify-between">
        <div className="relative w-full lg:max-w-xs">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
            strokeWidth={1.75}
          />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search by name or FR-ID..."
            aria-label="Search applications"
            className="h-9 w-full rounded-lg border border-line bg-canvas pl-9 pr-3 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:bg-surface focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by status"
            className="h-9 rounded-lg border border-line-strong bg-surface px-2.5 text-xs text-ink focus:border-accent focus:outline-none"
          >
            <option value="">All statuses</option>
            {APPLICATION_STATUS_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <select
            value={loanPurpose}
            onChange={(e) => {
              setLoanPurpose(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by loan purpose"
            className="h-9 rounded-lg border border-line-strong bg-surface px-2.5 text-xs text-ink focus:border-accent focus:outline-none"
          >
            <option value="">All purposes</option>
            {LOAN_PURPOSE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <select
            value={`${sortBy}:${sortOrder}`}
            onChange={(e) => {
              const [field, order] = e.target.value.split(':');
              setSortBy(field);
              setSortOrder(order);
              setPage(1);
            }}
            aria-label="Sort applications"
            className="h-9 rounded-lg border border-line-strong bg-surface px-2.5 text-xs text-ink focus:border-accent focus:outline-none"
          >
            <option value="createdAt:desc">Newest first</option>
            <option value="createdAt:asc">Oldest first</option>
            <option value="requestedLoanAmount:desc">Highest amount</option>
            <option value="requestedLoanAmount:asc">Lowest amount</option>
            <option value="fullName:asc">Applicant A–Z</option>
          </select>

          {search || status || loanPurpose ? (
            <button
              type="button"
              onClick={resetFilters}
              className="h-9 rounded-lg border border-line bg-canvas px-3 text-xs font-medium text-ink-secondary hover:bg-subtle hover:text-ink"
            >
              Reset
            </button>
          ) : null}
        </div>
      </div>

      <DataTable
        columns={columns}
        data={applications}
        rowKey="id"
        loading={loading}
        emptyTitle={
          search || status || loanPurpose
            ? 'No matching applications'
            : 'No loan applications yet'
        }
        emptyDescription={
          search || status || loanPurpose
            ? 'Try adjusting your search or filter criteria.'
            : 'Create your first borrower application to start tracking intake records.'
        }
        emptyAction={
          search || status || loanPurpose ? (
            <button
              type="button"
              onClick={resetFilters}
              className="rounded-lg border border-line-strong bg-surface px-3.5 py-2 text-xs font-medium text-ink hover:bg-subtle"
            >
              Clear filters
            </button>
          ) : (
            <Link
              to="/applications/new"
              className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-white hover:bg-accent-hover"
            >
              <Plus className="h-3.5 w-3.5" />
              New Application
            </Link>
          )
        }
      />

      {/* Server-side Pagination */}
      {!loading && pagination.totalRecords > 0 ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 px-1 text-xs text-ink-secondary">
          <p className="tabular-nums">
            Showing page <strong className="text-ink">{pagination.currentPage}</strong> of{' '}
            <strong className="text-ink">{pagination.totalPages}</strong> ({pagination.totalRecords}{' '}
            records)
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!pagination.hasPrevPage}
              onClick={() => setPage((prev) => Math.max(1, prev - 1))}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-line-strong bg-surface px-3 font-medium text-ink transition-colors hover:bg-subtle disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              Previous
            </button>
            <button
              type="button"
              disabled={!pagination.hasNextPage}
              onClick={() => setPage((prev) => prev + 1)}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-line-strong bg-surface px-3 font-medium text-ink transition-colors hover:bg-subtle disabled:opacity-40"
            >
              Next
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      ) : null}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete loan application?"
        description={
          deleteTarget
            ? `Application ${deleteTarget.applicationId} (${deleteTarget.applicant.fullName}) will be soft-deleted and removed from active queues and dashboard metrics.`
            : ''
        }
        confirmLabel="Delete Application"
        loading={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
