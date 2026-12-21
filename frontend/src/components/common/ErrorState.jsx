import { AlertCircle, RefreshCw } from 'lucide-react';

export function ErrorState({
  title = 'Unable to load data',
  message = 'An unexpected error occurred while contacting the service.',
  onRetry = null,
  retryLabel = 'Retry',
  compact = false,
}) {
  return (
    <div
      role="alert"
      className={`flex flex-col items-start gap-3 rounded-lg border border-risk-high-border bg-risk-high-bg/60 ${
        compact ? 'p-4' : 'p-5'
      }`}
    >
      <div className="flex items-start gap-3">
        <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-risk-high" strokeWidth={1.75} />
        <div>
          <h3 className="text-sm font-semibold text-risk-high">{title}</h3>
          <p className="mt-1 text-sm text-ink-secondary">{message}</p>
        </div>
      </div>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="ml-8 inline-flex items-center gap-1.5 rounded-md border border-line-strong bg-surface px-3 py-1.5 text-xs font-medium text-ink shadow-card transition-colors hover:bg-canvas"
        >
          <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} />
          {retryLabel}
        </button>
      ) : null}
    </div>
  );
}
