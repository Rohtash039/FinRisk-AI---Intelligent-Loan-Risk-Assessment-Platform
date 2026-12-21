import { Bot, CheckCircle2, Cpu, RefreshCw, Server } from 'lucide-react';
import { ErrorState, LoadingState, PageHeader } from '../components/common';
import { useHealthStatus } from '../hooks/useHealthStatus';
import { API_BASE_URL } from '../services/apiClient';
import { useDocumentTitle } from '../hooks/useDocumentTitle';

function ServiceHealthCard({ title, endpoint, icon: Icon, loading, result, onRetry }) {
  return (
    <section className="min-w-0 rounded-lg border border-line bg-surface p-5 shadow-card">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-line bg-canvas text-ink-secondary">
            <Icon className="h-4 w-4" strokeWidth={1.75} />
          </span>
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
            <p className="truncate font-mono text-xs text-ink-muted" title={endpoint}>
              {endpoint}
            </p>
          </div>
        </div>

        {!loading && result?.ok ? (
          <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded border border-risk-low-border bg-risk-low-bg px-2 py-0.5 text-xs font-medium text-risk-low">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
            Healthy
          </span>
        ) : null}
      </div>

      <div className="mt-4">
        {loading ? (
          <LoadingState label="Checking service endpoint..." compact />
        ) : result?.ok ? (
          <pre className="max-h-64 overflow-auto rounded-md border border-line bg-canvas p-3 font-mono text-[11.5px] leading-relaxed text-ink-secondary">
            {JSON.stringify(result.data, null, 2)}
          </pre>
        ) : (
          <ErrorState
            title="Service unreachable"
            message={result?.error || 'Could not retrieve health status.'}
            onRetry={onRetry}
            compact
          />
        )}
      </div>

      {result?.checkedAt ? (
        <p className="mt-3 text-[11.5px] text-ink-muted tabular-nums">
          Last checked: {new Date(result.checkedAt).toLocaleTimeString()}
        </p>
      ) : null}
    </section>
  );
}

export function SettingsPage() {
  useDocumentTitle('Settings');
  const { loading, backend, mlService, assistantService, refresh } = useHealthStatus();

  return (
    <div>
      <PageHeader
        title="Settings & Service Health"
        description="Inspect live readiness of the Express API, MongoDB Atlas, FastAPI ML service, and LangGraph AI Assistant."
        actions={
          <button
            type="button"
            onClick={refresh}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3.5 py-2 text-xs font-medium text-white shadow-card transition-colors hover:bg-accent-hover disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} strokeWidth={2} />
            Refresh Health Checks
          </button>
        }
      />

      <div className="grid gap-5 lg:grid-cols-3">
        <ServiceHealthCard
          title="Backend API & Atlas"
          endpoint={`${API_BASE_URL}/health/ready`}
          icon={Server}
          loading={loading}
          result={backend}
          onRetry={refresh}
        />

        <ServiceHealthCard
          title="ML Service (XGBoost)"
          endpoint="proxied · ml-service:8000/ready"
          icon={Cpu}
          loading={loading}
          result={mlService}
          onRetry={refresh}
        />

        <ServiceHealthCard
          title="Assistant (LangGraph)"
          endpoint="proxied · assistant-service:8001/health"
          icon={Bot}
          loading={loading}
          result={assistantService}
          onRetry={refresh}
        />
      </div>

      <section className="mt-6 rounded-lg border border-line bg-surface p-5 shadow-card">
        <h2 className="text-[15px] font-semibold text-ink">Platform Status Summary</h2>
        <dl className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-md border border-line bg-canvas p-3.5">
            <dt className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
              Database &amp; Vector Search
            </dt>
            <dd className="mt-1 text-sm font-medium text-ink">MongoDB Atlas · GridFS</dd>
          </div>
          <div className="rounded-md border border-line bg-canvas p-3.5">
            <dt className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
              Authentication &amp; RBAC
            </dt>
            <dd className="mt-1 text-sm font-medium text-ink">HTTP-Only JWT Cookies</dd>
          </div>
          <div className="rounded-md border border-line bg-canvas p-3.5">
            <dt className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
              Credit Risk &amp; Explainability
            </dt>
            <dd className="mt-1 text-sm font-medium text-ink">XGBoost v1.0.0 · TreeSHAP</dd>
          </div>
          <div className="rounded-md border border-line bg-canvas p-3.5">
            <dt className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
              RAG &amp; AI Assistant
            </dt>
            <dd className="mt-1 text-sm font-medium text-ink">LangGraph · Gemini 2.5 Flash</dd>
          </div>
        </dl>
      </section>
    </div>
  );
}
