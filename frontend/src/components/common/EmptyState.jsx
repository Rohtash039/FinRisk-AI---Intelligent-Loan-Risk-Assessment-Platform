import { Inbox } from 'lucide-react';

export function EmptyState({
  icon: Icon = Inbox,
  title = 'No data available',
  description = 'Once records are added, they will appear here.',
  meta = null,
  action = null,
  compact = false,
}) {
  return (
    <div
      className={`flex flex-col items-center justify-center text-center ${
        compact ? 'px-6 py-10' : 'rounded-lg border border-dashed border-line-strong bg-surface px-6 py-16'
      }`}
    >
      <div className="flex h-11 w-11 items-center justify-center rounded-lg border border-line bg-canvas text-ink-secondary">
        <Icon className="h-5 w-5" strokeWidth={1.75} />
      </div>
      <h3 className="mt-4 text-sm font-semibold text-ink">{title}</h3>
      <p className="mt-1.5 max-w-md text-sm leading-relaxed text-ink-secondary">{description}</p>
      {meta ? (
        <p className="mt-3 rounded border border-line bg-canvas px-2.5 py-1 text-xs font-medium text-ink-muted">
          {meta}
        </p>
      ) : null}
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}
