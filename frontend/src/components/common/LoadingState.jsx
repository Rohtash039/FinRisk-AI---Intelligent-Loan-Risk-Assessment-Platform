import { Loader2 } from 'lucide-react';

export function LoadingState({
  label = 'Loading workspace...',
  description = null,
  compact = false,
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex flex-col items-center justify-center text-center ${
        compact ? 'px-6 py-10' : 'rounded-lg border border-line bg-surface px-6 py-14 shadow-card'
      }`}
    >
      <Loader2 className="h-5 w-5 animate-spin text-accent" strokeWidth={2} />
      <p className="mt-3 text-sm font-medium text-ink">{label}</p>
      {description ? <p className="mt-1 max-w-sm text-xs text-ink-muted">{description}</p> : null}
    </div>
  );
}
