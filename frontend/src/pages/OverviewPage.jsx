import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  BarChart3,
  Calendar,
  CheckCircle2,
  Clock,
  DollarSign,
  FileText,
  Info,
  Plus,
  RefreshCw,
} from 'lucide-react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ErrorState, LoadingState, StatusBadge } from '../components/common';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { formatApiError } from '../services/apiClient';
import { getDashboardOverviewRequest } from '../services/dashboardService';
import {
  EMPLOYMENT_LABELS,
  PURPOSE_LABELS,
  formatCompactCurrency,
  formatCurrency,
  formatDate,
} from '../utils/applicationConstants';

const TIME_RANGES = [
  { id: 'all', label: 'All' },
  { id: '7d', label: '7D' },
  { id: '30d', label: '30D' },
  { id: '90d', label: '90D' },
  { id: '6m', label: '6M' },
  { id: '1y', label: '1Y' },
];

const PIPELINE_COLORS = {
  draft: 'bg-slate-400',
  pending_review: 'bg-kpi-orange',
  completed: 'bg-kpi-green',
  withdrawn: 'bg-rose-500',
};

function SparklineKpiCard({
  label,
  value,
  accentColor,
  borderClass,
  iconBgClass,
  icon: Icon,
  trendData,
  dataKey,
  secondaryKey = null,
  secondaryColor = '#94A3B8',
  footerStat,
  rangeLabel,
}) {
  const safeTrend = Array.isArray(trendData) ? trendData : [];
  const activePoints = safeTrend.filter((row) => Number(row?.[dataKey] || 0) > 0).length;
  const hasSecondary = secondaryKey
    ? safeTrend.some((row) => Number(row?.[secondaryKey] || 0) > 0)
    : false;
  const hasActivity = activePoints > 0 || hasSecondary;
  const showDots = activePoints <= 2;

  return (
    <article
      className={`flex h-full flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-kpi transition-shadow hover:shadow-md ${borderClass} border-t-[3px]`}
    >
      <div className="flex-1 p-5 pb-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-muted">
              {label}
            </p>
            <p className="mt-1.5 text-[28px] font-bold leading-none tracking-tight text-ink tabular-nums">
              {value}
            </p>
          </div>
          <span
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white shadow-sm ${iconBgClass}`}
          >
            <Icon className="h-5 w-5" strokeWidth={2} />
          </span>
        </div>

        {/* Mini linear sparkline powered by real monthly MongoDB trend buckets */}
        <div className="mt-4 h-[52px] w-full">
          {hasActivity ? (
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={safeTrend} margin={{ top: 6, right: 6, bottom: 4, left: 6 }}>
                <Line
                  type="linear"
                  dataKey={dataKey}
                  stroke={accentColor}
                  strokeWidth={2}
                  dot={
                    showDots
                      ? { r: 2.5, fill: accentColor, stroke: '#FFFFFF', strokeWidth: 1 }
                      : false
                  }
                  isAnimationActive={false}
                />
                {secondaryKey && hasSecondary ? (
                  <Line
                    type="linear"
                    dataKey={secondaryKey}
                    stroke={secondaryColor}
                    strokeWidth={1.75}
                    strokeDasharray="3 3"
                    dot={false}
                    isAnimationActive={false}
                  />
                ) : null}
              </LineChart>
            </ResponsiveContainer>
          ) : (
            <div className="flex h-full items-center border-b border-dashed border-line-strong/80 pb-1">
              <span className="text-[11px] text-ink-muted">No monthly activity yet</span>
            </div>
          )}
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-line/80 bg-canvas/40 px-5 py-2.5 text-[11px] text-ink-muted">
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${
              hasActivity ? 'bg-kpi-green' : 'bg-slate-300'
            }`}
            aria-hidden="true"
          />
          <span className={`font-medium ${hasActivity ? 'text-kpi-green' : 'text-ink-muted'}`}>
            Live
          </span>
          <span className="truncate tabular-nums text-ink-secondary">{footerStat}</span>
        </div>
        <span className="shrink-0 whitespace-nowrap rounded-full border border-line bg-surface px-2 py-0.5 text-[10.5px] font-medium text-ink-muted">
          {rangeLabel}
        </span>
      </div>
    </article>
  );
}

function TrendsTooltip({ active, payload, label }) {
  if (!active || !payload || payload.length === 0) return null;

  const row = payload[0].payload;
  return (
    <div className="rounded-xl border border-line bg-surface p-3 text-xs shadow-popover">
      <p className="font-semibold text-ink">{label}</p>
      <div className="mt-1.5 space-y-1 tabular-nums text-ink-secondary">
        <p>Requested: {formatCurrency(row.totalAmount || 0)}</p>
        <p>Applications: {row.totalCount || 0}</p>
        <p>Pending Review: {row.pendingCount || 0}</p>
        <p>Completed: {row.completedCount || 0}</p>
        {Number(row.draftCount || 0) > 0 ? <p>Drafts: {row.draftCount}</p> : null}
      </div>
    </div>
  );
}

export function OverviewPage() {
  useDocumentTitle('Dashboard');

  const [range, setRange] = useState('all');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [loadedAt, setLoadedAt] = useState(null);

  const loadDashboard = useCallback(
    async (selectedRange = range, isRefresh = false) => {
      if (isRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError('');

      try {
        const overview = await getDashboardOverviewRequest(selectedRange);
        setData(overview);
        setLoadedAt(new Date());
      } catch (err) {
        setError(formatApiError(err));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [range]
  );

  useEffect(() => {
    loadDashboard(range, false);
  }, [range, loadDashboard]);

  const activeRangeLabel = TIME_RANGES.find((r) => r.id === range)?.label || 'All';
  const completionRate =
    data && data.totalApplications > 0
      ? ((data.completedApplications / data.totalApplications) * 100).toFixed(1)
      : '0.0';
  const pendingShare =
    data && data.totalApplications > 0
      ? ((data.pendingApplications / data.totalApplications) * 100).toFixed(0)
      : '0';
  const openApplicationsCount = data
    ? (data.draftApplications || 0) + (data.pendingApplications || 0)
    : 0;

  const trendSeries = Array.isArray(data?.monthlyApplicationTrends)
    ? data.monthlyApplicationTrends
    : [];
  const activeTrendMonths = trendSeries.filter(
    (row) => Number(row.totalCount || 0) > 0 || Number(row.totalAmount || 0) > 0
  );
  const activeMonthsCount = activeTrendMonths.length;
  const peakMonth = activeTrendMonths.reduce(
    (best, row) => (!best || Number(row.totalAmount || 0) > Number(best.totalAmount || 0) ? row : best),
    null
  );
  const isSparseTrend = activeMonthsCount > 0 && activeMonthsCount <= 2;
  const mlTooltip =
    'XGBoost v1.0.0 binary default-risk classifier with Isotonic Regression probability calibration and TreeSHAP log-odds explanations.';

  const timestampLabel = loadedAt
    ? loadedAt.toLocaleString('en-US', {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : 'Connecting to MongoDB Atlas...';

  return (
    <div className="space-y-5">
      {/* Header Row */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-[26px] font-bold tracking-tight text-ink">Dashboard</h1>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-emerald-700">
              <span className="h-1.5 w-1.5 rounded-full bg-kpi-green" />
              Live
            </span>
            {data?.scope ? (
              <span className="rounded-full border border-line bg-surface px-2.5 py-0.5 text-[11px] font-medium capitalize text-ink-muted">
                {data.scope} scope
              </span>
            ) : null}
          </div>
          <p className="mt-1 text-xs text-ink-muted">{timestampLabel}</p>
          <p className="mt-1 text-sm text-ink-secondary">
            Monitor loan applications, portfolio activity, and credit risk in one place.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => loadDashboard(range, true)}
            disabled={loading || refreshing}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3.5 text-xs font-medium text-ink shadow-card transition-colors hover:bg-subtle disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <Link
            to="/applications/new"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover"
          >
            <Plus className="h-4 w-4" strokeWidth={2.2} />
            New Application
          </Link>
          <Link
            to="/applications"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3.5 text-xs font-medium text-ink shadow-card transition-colors hover:bg-subtle"
          >
            <FileText className="h-3.5 w-3.5" />
            View Queue
          </Link>
        </div>
      </div>

      {/* Inline Contextual Summary Strip (non-redundant with the 4 KPI cards below) */}
      {data ? (
        <section
          aria-label="Portfolio summary strip"
          className="grid grid-cols-2 divide-y divide-line rounded-2xl border border-line bg-surface shadow-card sm:divide-y-0 lg:grid-cols-4 lg:divide-x"
        >
          <div className="flex items-center justify-between gap-2 px-4 py-3">
            <span className="text-[11.5px] leading-tight text-ink-muted">Avg. Loan Size</span>
            <span className="text-sm font-bold tabular-nums text-ink">
              {data.totalApplications > 0
                ? formatCompactCurrency(data.averageRequestedLoanAmount)
                : '—'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 px-4 py-3">
            <span className="text-[11.5px] leading-tight text-ink-muted">Completion Rate</span>
            <span className="text-sm font-bold tabular-nums text-ink">
              {data.totalApplications > 0 ? `${completionRate}%` : '—'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 px-4 py-3">
            <span className="text-[11.5px] leading-tight text-ink-muted">Draft / Withdrawn</span>
            <span className="text-sm font-bold tabular-nums text-ink">
              {data.draftApplications} / {data.withdrawnApplications}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 px-4 py-3">
            <span
              className="inline-flex items-center gap-1 text-[11.5px] leading-tight text-ink-muted"
              title={mlTooltip}
            >
              High Risk (ML)
              <Info className="h-3 w-3 text-ink-muted/80" aria-hidden="true" />
            </span>
            <span
              className={`rounded px-1.5 py-0.5 text-[11px] font-semibold tabular-nums ${
                data.highRiskApplications === null
                  ? 'bg-subtle text-ink-muted'
                  : data.highRiskApplications > 0
                    ? 'bg-rose-50 text-rose-700'
                    : 'bg-emerald-50 text-emerald-700'
              }`}
            >
              {data.highRiskApplications ?? 'Not scored'}
            </span>
          </div>
        </section>
      ) : null}

      {/* Time Range Selector */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1.5 text-xs font-medium text-ink-muted">Time range</span>
          {TIME_RANGES.map((item) => {
            const active = range === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setRange(item.id)}
                className={`rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-accent text-white shadow-sm'
                    : 'text-ink-secondary hover:bg-surface hover:text-ink'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="inline-flex items-center gap-1.5 rounded-full border border-accent-border bg-accent-light px-3 py-1 text-xs font-medium text-accent">
          <Calendar className="h-3.5 w-3.5" />
          <span>Range: {activeRangeLabel}</span>
        </div>
      </div>

      {error ? (
        <ErrorState
          title="Could not load dashboard metrics"
          message={error}
          onRetry={() => loadDashboard(range, false)}
        />
      ) : loading ? (
        <LoadingState
          label="Loading live dashboard..."
          description="Aggregating loan application records from MongoDB Atlas."
        />
      ) : data ? (
        <>
          {/* 4 KPI Cards with Colored Top Borders & Honest Linear Sparklines */}
          <section aria-label="Key metrics" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <SparklineKpiCard
              label="Requested Volume"
              value={formatCompactCurrency(data.totalRequestedLoanAmount)}
              accentColor="#16A34A"
              borderClass="border-t-kpi-green"
              iconBgClass="bg-kpi-green"
              icon={DollarSign}
              trendData={trendSeries}
              dataKey="totalAmount"
              footerStat={
                data.totalApplications > 0 ? 'Active portfolio volume' : 'No submissions yet'
              }
              rangeLabel={activeRangeLabel}
            />
            <SparklineKpiCard
              label="Total Applications"
              value={data.totalApplications.toLocaleString()}
              accentColor="#1A63F8"
              borderClass="border-t-kpi-blue"
              iconBgClass="bg-kpi-blue"
              icon={FileText}
              trendData={trendSeries}
              dataKey="totalCount"
              secondaryKey="draftCount"
              secondaryColor="#64748B"
              footerStat={
                data.totalApplications > 0
                  ? `${openApplicationsCount} open in pipeline`
                  : 'Ready for intake'
              }
              rangeLabel={activeRangeLabel}
            />
            <SparklineKpiCard
              label="Pending Review"
              value={data.pendingApplications.toLocaleString()}
              accentColor="#EA8A1A"
              borderClass="border-t-kpi-orange"
              iconBgClass="bg-kpi-orange"
              icon={Clock}
              trendData={trendSeries}
              dataKey="pendingCount"
              footerStat={
                data.totalApplications > 0 ? `${pendingShare}% of total` : 'Awaiting review'
              }
              rangeLabel={activeRangeLabel}
            />
            <SparklineKpiCard
              label="Completed"
              value={data.completedApplications.toLocaleString()}
              accentColor="#7C3AED"
              borderClass="border-t-kpi-violet"
              iconBgClass="bg-kpi-violet"
              icon={CheckCircle2}
              trendData={trendSeries}
              dataKey="completedCount"
              footerStat={
                data.completedApplications > 0 ? 'Finalized decisions' : 'None finalized yet'
              }
              rangeLabel={activeRangeLabel}
            />
          </section>

          {/* Main Analytics Row: Trends + Pipeline */}
          <section className="grid gap-5 xl:grid-cols-12">
            {/* Monthly Application Trends */}
            <div className="flex flex-col rounded-2xl border border-line bg-surface p-5 shadow-card xl:col-span-8">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-[17px] font-bold tracking-tight text-ink">
                      Monthly Application Trends
                    </h2>
                    {activeMonthsCount === 1 ? (
                      <span className="rounded-full border border-line bg-canvas px-2 py-0.5 text-[10.5px] font-medium text-ink-muted">
                        Single active month
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-0.5 text-xs text-ink-muted">
                    Monthly requested loan volume (bars) and submission count (markers) —{' '}
                    {trendSeries.length || (range === '1y' ? 12 : 6)}-month window
                  </p>
                </div>
                <div className="flex items-center gap-3 text-xs text-ink-secondary">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-kpi-blue" />
                    Volume ($)
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-kpi-green" />
                    Applications
                  </span>
                </div>
              </div>

              {/* Trend-specific summary sub-row (avoids repeating KPI card figures) */}
              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-line bg-canvas/60 px-3.5 py-2.5">
                  <p className="text-[11px] font-medium text-ink-muted">Active Months</p>
                  <p className="mt-1 text-sm font-bold tabular-nums text-ink">
                    {trendSeries.length > 0
                      ? `${activeMonthsCount} of ${trendSeries.length}`
                      : '0'}
                  </p>
                </div>
                <div className="rounded-xl border border-line bg-canvas/60 px-3.5 py-2.5">
                  <p className="text-[11px] font-medium text-ink-muted">Peak Volume Month</p>
                  <p className="mt-1 truncate text-sm font-bold tabular-nums text-ink">
                    {peakMonth
                      ? `${peakMonth.label} · ${formatCompactCurrency(peakMonth.totalAmount)}`
                      : 'No activity'}
                  </p>
                </div>
                <div
                  className="rounded-xl border border-line bg-canvas/60 px-3.5 py-2.5"
                  title={mlTooltip}
                >
                  <p className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-muted">
                    ML Risk Scoring
                    <Info className="h-3 w-3 text-ink-muted/80" aria-hidden="true" />
                  </p>
                  <p className="mt-1 text-xs font-semibold text-ink">
                    XGBoost v1.0.0{' '}
                    <span className="font-normal text-ink-muted">
                      ·{' '}
                      {data.highRiskState?.available
                        ? `${data.highRiskState.assessedCount} assessed`
                        : 'Ready to score'}
                    </span>
                  </p>
                </div>
              </div>

              <div className="mt-5 h-[240px] w-full">
                {activeMonthsCount === 0 ? (
                  <div className="flex h-full flex-col items-center justify-center rounded-xl border border-dashed border-line-strong bg-canvas/50 px-6 text-center">
                    <BarChart3 className="h-7 w-7 text-ink-muted/70" strokeWidth={1.6} />
                    <p className="mt-2.5 text-sm font-semibold text-ink">
                      No application activity in this period
                    </p>
                    <p className="mt-1 max-w-sm text-xs text-ink-muted">
                      Create a loan application or select a wider range to populate monthly volume
                      and count bars.
                    </p>
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart
                      data={trendSeries}
                      margin={{ top: 10, right: 12, left: -4, bottom: 0 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E9EDF2" />
                      <XAxis
                        dataKey="label"
                        tick={{ fill: '#64748B', fontSize: 12 }}
                        axisLine={{ stroke: '#E5E7EB' }}
                        tickLine={false}
                      />
                      <YAxis
                        yAxisId="amount"
                        tick={{ fill: '#64748B', fontSize: 11 }}
                        axisLine={false}
                        tickLine={false}
                        tickFormatter={(v) => (v >= 1000 ? `$${Math.round(v / 1000)}k` : `$${v}`)}
                      />
                      <YAxis
                        yAxisId="count"
                        orientation="right"
                        allowDecimals={false}
                        domain={[0, 'auto']}
                        tick={{ fill: '#16A34A', fontSize: 11 }}
                        axisLine={false}
                        tickLine={false}
                        width={28}
                      />
                      <Tooltip content={<TrendsTooltip />} cursor={{ fill: 'rgba(26, 99, 248, 0.05)' }} />
                      <Bar
                        yAxisId="amount"
                        dataKey="totalAmount"
                        fill="#1A63F8"
                        radius={[6, 6, 0, 0]}
                        maxBarSize={isSparseTrend ? 48 : 34}
                        isAnimationActive={false}
                      />
                      <Line
                        yAxisId="count"
                        type="linear"
                        dataKey="totalCount"
                        stroke="#16A34A"
                        strokeWidth={2}
                        dot={{ r: 3.5, fill: '#16A34A', stroke: '#FFFFFF', strokeWidth: 1.5 }}
                        activeDot={{ r: 5 }}
                        connectNulls={false}
                        isAnimationActive={false}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>

            {/* Application Pipeline */}
            <div className="flex flex-col rounded-2xl border border-line bg-surface p-5 shadow-card xl:col-span-4">
              <div>
                <h2 className="text-[17px] font-bold tracking-tight text-ink">Loan Pipeline</h2>
                <p className="mt-0.5 text-xs text-ink-muted">
                  Status distribution across live applications
                </p>
              </div>

              <div className="mt-5 flex-1 space-y-4">
                {data.applicationStatusDistribution.length === 0 ? (
                  <div className="flex h-full min-h-[140px] items-center justify-center rounded-xl border border-dashed border-line-strong bg-canvas/50 px-4 text-center text-xs text-ink-muted">
                    No pipeline status breakdown available yet.
                  </div>
                ) : (
                  data.applicationStatusDistribution.map((item) => (
                    <div key={item.status}>
                      <div className="flex items-baseline justify-between gap-2 text-xs">
                        <span className="font-medium text-ink">{item.label}</span>
                        <span className="tabular-nums text-ink-secondary">
                          <strong className="font-semibold text-ink">{item.count}</strong>{' '}
                          <span className="text-ink-muted">({item.percentage}%)</span>
                        </span>
                      </div>
                      <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-subtle">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${
                            PIPELINE_COLORS[item.status] || 'bg-accent'
                          }`}
                          style={{
                            width: `${item.count > 0 ? Math.max(item.percentage, 3) : 0}%`,
                          }}
                        />
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="mt-5 rounded-xl border border-dashed border-line-strong bg-canvas px-3.5 py-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                    ML Risk Classification
                  </p>
                  <span className="rounded bg-surface px-1.5 py-0.5 font-mono text-[10px] font-medium text-ink-secondary border border-line">
                    XGBoost v1.0.0
                  </span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">
                  {data.highRiskState?.available
                    ? data.highRiskState.reason
                    : 'No persisted risk assessments yet. Score an eligible application to compute calibrated default probability and TreeSHAP drivers.'}
                </p>
                <Link
                  to="/assessments"
                  className="mt-2 inline-flex text-xs font-semibold text-accent hover:text-accent-hover"
                >
                  Open Risk Assessments →
                </Link>
              </div>
            </div>
          </section>

          {/* Recent Applications Table */}
          <section className="rounded-2xl border border-line bg-surface shadow-card">
            <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
              <div>
                <h2 className="text-[16px] font-bold tracking-tight text-ink">
                  Recent Loan Applications
                </h2>
                <p className="text-xs text-ink-muted">
                  Latest loan applications submitted to your portfolio.
                </p>
              </div>
              <Link
                to="/applications"
                className="text-xs font-semibold text-accent hover:text-accent-hover"
              >
                View all →
              </Link>
            </div>

            {data.recentApplications.length === 0 ? (
              <div className="px-6 py-12 text-center">
                <p className="text-sm font-semibold text-ink">No loan applications yet</p>
                <p className="mt-1 text-xs text-ink-secondary">
                  Create your first borrower application to populate live metrics and trend charts.
                </p>
                <Link
                  to="/applications/new"
                  className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-white hover:bg-accent-hover"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Create Application
                </Link>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full border-collapse text-left">
                  <thead>
                    <tr className="border-b border-line bg-canvas/60 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                      <th className="px-5 py-3">Application ID</th>
                      <th className="px-4 py-3">Applicant</th>
                      <th className="px-4 py-3">Purpose</th>
                      <th className="px-4 py-3">Employment</th>
                      <th className="px-4 py-3 text-right">Amount</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-5 py-3 text-right">Submitted</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line text-sm">
                    {data.recentApplications.map((app) => (
                      <tr key={app.id} className="transition-colors hover:bg-canvas/60">
                        <td className="px-5 py-3.5 font-mono text-xs font-medium text-accent">
                          <Link to={`/applications/${app.id}`} className="hover:underline">
                            {app.applicationId}
                          </Link>
                        </td>
                        <td className="px-4 py-3.5 font-medium text-ink">
                          <Link to={`/applications/${app.id}`} className="hover:text-accent">
                            {app.applicantName}
                          </Link>
                        </td>
                        <td className="px-4 py-3.5 text-ink-secondary">
                          {PURPOSE_LABELS[app.loanPurpose] || app.loanPurpose}
                        </td>
                        <td className="px-4 py-3.5 text-ink-secondary">
                          {EMPLOYMENT_LABELS[app.employmentType] || app.employmentType}
                        </td>
                        <td className="px-4 py-3.5 text-right font-semibold tabular-nums text-ink">
                          {formatCurrency(app.requestedLoanAmount)}
                        </td>
                        <td className="px-4 py-3.5">
                          <StatusBadge status={app.status} />
                        </td>
                        <td className="px-5 py-3.5 text-right text-xs tabular-nums text-ink-muted">
                          {formatDate(app.createdAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}
