import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  Loader2,
  Play,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  DataTable,
  ErrorState,
  LoadingState,
  PageHeader,
  RiskBadge,
} from '../components/common';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { formatApiError } from '../services/apiClient';
import { listApplicationsRequest } from '../services/applicationService';
import {
  createAssessmentRequest,
  getGlobalExplainabilityRequest,
  listAssessmentsRequest,
} from '../services/assessmentService';
import { formatDateTime } from '../utils/applicationConstants';

function GlobalTooltip({ active, payload }) {
  if (!active || !payload || payload.length === 0) return null;
  const item = payload[0].payload;
  return (
    <div className="rounded-xl border border-line bg-surface p-3 text-xs shadow-popover">
      <p className="font-semibold text-ink">{item.displayName}</p>
      <p className="mt-1 tabular-nums text-ink-secondary">
        Mean |SHAP|: <strong className="text-ink">{item.meanAbsShap.toFixed(4)}</strong>
      </p>
      <p className="tabular-nums text-ink-secondary">
        Share of impact: <strong className="text-accent">{item.importancePct}%</strong>
      </p>
    </div>
  );
}

export function RiskAssessmentsPage() {
  useDocumentTitle('Risk Assessments');

  const [assessments, setAssessments] = useState([]);
  const [pagination, setPagination] = useState({
    totalRecords: 0,
    currentPage: 1,
    totalPages: 1,
    hasNextPage: false,
    hasPrevPage: false,
  });
  const [page, setPage] = useState(1);
  const [riskFilter, setRiskFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [globalInfo, setGlobalInfo] = useState(null);
  const [globalLoading, setGlobalLoading] = useState(true);
  const [globalError, setGlobalError] = useState('');

  const [eligibleApps, setEligibleApps] = useState([]);
  const [selectedAppId, setSelectedAppId] = useState('');
  const [runningAssessment, setRunningAssessment] = useState(false);
  const [runError, setRunError] = useState('');
  const [runSuccess, setRunSuccess] = useState('');

  const loadAssessments = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = { page, limit: 10 };
      if (riskFilter) params.riskLabel = riskFilter;
      const result = await listAssessmentsRequest(params);
      setAssessments(result?.assessments || []);
      if (result?.pagination) setPagination(result.pagination);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  }, [page, riskFilter]);

  const loadGlobal = useCallback(async () => {
    setGlobalLoading(true);
    setGlobalError('');
    try {
      const result = await getGlobalExplainabilityRequest();
      setGlobalInfo(result);
    } catch (err) {
      setGlobalError(formatApiError(err));
    } finally {
      setGlobalLoading(false);
    }
  }, []);

  const loadEligibleApplications = useCallback(async () => {
    try {
      const result = await listApplicationsRequest({ limit: 50, sortBy: 'createdAt', sortOrder: 'desc' });
      const active = (result?.applications || []).filter((a) => a.status !== 'withdrawn');
      setEligibleApps(active);
      setSelectedAppId((prev) => prev || active[0]?.id || '');
    } catch {
      // Leave selector empty; error banner is shown if user attempts to run
    }
  }, []);

  useEffect(() => {
    loadAssessments();
  }, [loadAssessments]);

  useEffect(() => {
    loadGlobal();
    loadEligibleApplications();
  }, [loadGlobal, loadEligibleApplications]);

  const handleRunAssessment = async () => {
    if (!selectedAppId) return;
    setRunningAssessment(true);
    setRunError('');
    setRunSuccess('');

    try {
      const created = await createAssessmentRequest(selectedAppId);
      setRunSuccess(
        `Assessment #${created.assessmentNumber} completed for ${created.applicationId} (${(
          created.defaultProbability * 100
        ).toFixed(1)}% default probability).`
      );
      setPage(1);
      await loadAssessments();
    } catch (err) {
      setRunError(formatApiError(err));
    } finally {
      setRunningAssessment(false);
    }
  };

  const columns = [
    {
      key: 'applicationId',
      header: 'Application ID',
      cellClassName: 'font-mono text-xs font-semibold text-accent',
      render: (row) => (
        <Link to={`/assessments/${row.id}`} className="hover:underline">
          {row.applicationId}
        </Link>
      ),
    },
    {
      key: 'assessmentNumber',
      header: 'Run #',
      align: 'right',
      cellClassName: 'tabular-nums text-xs text-ink-secondary',
      render: (row) => `#${row.assessmentNumber}`,
    },
    {
      key: 'defaultProbability',
      header: 'Default Prob.',
      align: 'right',
      cellClassName: 'tabular-nums font-semibold text-ink',
      render: (row) => `${(row.defaultProbability * 100).toFixed(2)}%`,
    },
    {
      key: 'riskLabel',
      header: 'Risk Label',
      render: (row) => (
        <RiskBadge
          tier={row.riskLabel === 'high_risk' ? 'high' : 'low'}
          label={row.riskLabel === 'high_risk' ? 'High Risk' : 'Low Risk'}
        />
      ),
    },
    {
      key: 'modelVersion',
      header: 'Model',
      cellClassName: 'font-mono text-xs text-ink-secondary',
      render: (row) => `${row.modelName} ${row.modelVersion}`,
    },
    {
      key: 'assessedAt',
      header: 'Assessed At',
      align: 'right',
      cellClassName: 'tabular-nums text-xs text-ink-muted',
      render: (row) => formatDateTime(row.assessedAt),
    },
    {
      key: 'actions',
      header: 'Details',
      align: 'right',
      render: (row) => (
        <Link
          to={`/assessments/${row.id}`}
          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-accent hover:bg-accent-light"
        >
          <Eye className="h-3.5 w-3.5" />
          Explain
        </Link>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Risk Assessments"
        description="Evaluate borrower default risk using machine learning and explore feature-level explanations for every assessment."
        badge={
          <span className="rounded-full border border-accent-border bg-accent-light px-2.5 py-0.5 text-[11px] font-semibold text-accent">
            Live Scoring
          </span>
        }
        actions={
          <button
            type="button"
            onClick={() => {
              loadAssessments();
              loadGlobal();
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3.5 text-xs font-medium text-ink shadow-card hover:bg-subtle"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        }
      />

      {/* Run Assessment Bar */}
      <section className="rounded-2xl border border-line bg-surface p-5 shadow-card">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0 flex-1">
            <h2 className="text-[15px] font-semibold text-ink">Run Credit Risk Assessment</h2>
            <p className="mt-0.5 text-xs text-ink-muted">
              Borrower financial features are securely processed by the ML service. Previous
              assessments remain available in assessment history.
            </p>
            <div className="mt-3 flex flex-col gap-2.5 sm:flex-row sm:items-center">
              <select
                value={selectedAppId}
                onChange={(e) => setSelectedAppId(e.target.value)}
                disabled={eligibleApps.length === 0 || runningAssessment}
                aria-label="Select loan application to assess"
                className="h-10 min-w-0 flex-1 rounded-lg border border-line-strong bg-surface px-3 text-sm text-ink focus:border-accent focus:outline-none disabled:bg-canvas disabled:text-ink-muted sm:max-w-md"
              >
                {eligibleApps.length === 0 ? (
                  <option value="">No eligible loan applications available</option>
                ) : (
                  eligibleApps.map((app) => (
                    <option key={app.id} value={app.id}>
                      {app.applicationId} — {app.applicant.fullName} ($
                      {app.loan.requestedLoanAmount.toLocaleString()})
                    </option>
                  ))
                )}
              </select>

              <button
                type="button"
                disabled={!selectedAppId || runningAssessment}
                onClick={handleRunAssessment}
                className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-lg bg-accent px-4 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover disabled:opacity-60"
              >
                {runningAssessment ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Scoring...
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5" />
                    Run Assessment
                  </>
                )}
              </button>
            </div>
          </div>
        </div>

        {runSuccess ? (
          <p
            role="status"
            className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800"
          >
            {runSuccess}
          </p>
        ) : null}

        {runError ? (
          <div className="mt-3">
            <ErrorState title="Assessment failed" message={runError} compact />
          </div>
        ) : null}
      </section>

      {/* Global Model Explainability */}
      <section className="rounded-2xl border border-line bg-surface p-5 shadow-card">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-[16px] font-bold text-ink">Global Feature Importance</h2>
            <p className="mt-0.5 text-xs text-ink-muted">
              {globalInfo
                ? `${globalInfo.modelName} ${globalInfo.modelVersion} · ${globalInfo.method} · ${globalInfo.sampleDescription}`
                : 'Loaded directly from the active FastAPI ML service.'}
            </p>
          </div>
          {globalInfo ? (
            <span className="rounded-full border border-line bg-canvas px-2.5 py-0.5 font-mono text-[11px] font-medium text-ink-secondary">
              base log-odds: {globalInfo.baseValue.toFixed(6)}
            </span>
          ) : null}
        </div>

        <div className="mt-4">
          {globalLoading ? (
            <LoadingState label="Loading global SHAP importance..." compact />
          ) : globalError ? (
            <ErrorState
              title="Global explainability unavailable"
              message={globalError}
              onRetry={loadGlobal}
              compact
            />
          ) : globalInfo ? (
            <div className="h-[290px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={globalInfo.features}
                  layout="vertical"
                  margin={{ top: 4, right: 24, left: 24, bottom: 4 }}
                  barSize={18}
                >
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#E9EDF2" />
                  <XAxis
                    type="number"
                    tick={{ fill: '#64748B', fontSize: 11 }}
                    axisLine={{ stroke: '#E5E7EB' }}
                    tickLine={false}
                    tickFormatter={(v) => `${v}%`}
                  />
                  <YAxis
                    type="category"
                    dataKey="displayName"
                    width={175}
                    tick={{ fill: '#334155', fontSize: 12 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip content={<GlobalTooltip />} cursor={{ fill: '#F5F7FA' }} />
                  <Bar dataKey="importancePct" fill="#1A63F8" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : null}
        </div>
      </section>

      {/* Assessment History Table */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[16px] font-bold text-ink">Assessment History</h2>
            <p className="text-xs text-ink-muted">
              Immutable historical risk scoring records ({pagination.totalRecords} total)
            </p>
          </div>
          <select
            value={riskFilter}
            onChange={(e) => {
              setRiskFilter(e.target.value);
              setPage(1);
            }}
            aria-label="Filter assessments by risk label"
            className="h-9 rounded-lg border border-line-strong bg-surface px-2.5 text-xs text-ink focus:border-accent focus:outline-none"
          >
            <option value="">All risk labels</option>
            <option value="high_risk">High Risk</option>
            <option value="low_risk">Low Risk</option>
          </select>
        </div>

        {error ? (
          <ErrorState
            title="Could not load assessment history"
            message={error}
            onRetry={loadAssessments}
            compact
          />
        ) : (
          <DataTable
            columns={columns}
            data={assessments}
            rowKey="id"
            loading={loading}
            emptyTitle="No risk assessments recorded yet"
            emptyDescription="Select an eligible loan application above and click Run Assessment to generate a real XGBoost prediction and SHAP explanation."
            emptyAction={
              <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-canvas px-3 py-1 text-xs text-ink-muted">
                <ShieldCheck className="h-3.5 w-3.5" />
                Zero mock predictions shown
              </span>
            }
          />
        )}

        {!loading && pagination.totalRecords > 0 ? (
          <div className="flex items-center justify-between px-1 text-xs text-ink-secondary">
            <span className="tabular-nums">
              Page <strong className="text-ink">{pagination.currentPage}</strong> of{' '}
              <strong className="text-ink">{pagination.totalPages}</strong>
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!pagination.hasPrevPage}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-line-strong bg-surface px-3 font-medium text-ink hover:bg-subtle disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Previous
              </button>
              <button
                type="button"
                disabled={!pagination.hasNextPage}
                onClick={() => setPage((p) => p + 1)}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-line-strong bg-surface px-3 font-medium text-ink hover:bg-subtle disabled:opacity-40"
              >
                Next
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        ) : null}
      </section>
    </div>
  );
}
