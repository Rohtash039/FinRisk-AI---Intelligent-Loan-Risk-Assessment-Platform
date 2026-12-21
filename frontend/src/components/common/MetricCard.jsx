import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';

export function MetricCard({
  label,
  value,
  delta = null,
  deltaDirection = 'neutral',
  caption = null,
  icon: Icon = null,
  emphasis = 'default',
}) {
  const deltaStyles = {
    up: 'text-accent bg-accent-light',
    down: 'text-ink-secondary bg-subtle',
    neutral: 'text-ink-secondary bg-subtle',
  };

  const valueAccent =
    emphasis === 'risk'
      ? 'text-risk-high'
      : emphasis === 'pending'
        ? 'text-ink'
        : 'text-ink';

  const DeltaIcon =
    deltaDirection === 'up'
      ? ArrowUpRight
      : deltaDirection === 'down'
        ? ArrowDownRight
        : Minus;

  return (
    <article className="rounded-lg border border-line bg-surface p-5 shadow-card transition-colors hover:border-line-strong">
      <div className="flex items-start justify-between gap-3">
        <p className="text-[13px] font-medium text-ink-secondary">{label}</p>
        {Icon ? (
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-line bg-canvas text-ink-secondary">
            <Icon className="h-4 w-4" strokeWidth={1.75} />
          </span>
        ) : null}
      </div>

      <p className={`mt-3 text-[28px] font-semibold leading-none tracking-tight tabular-nums ${valueAccent}`}>
        {value}
      </p>

      {delta || caption ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {delta ? (
            <span
              className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-xs font-medium tabular-nums ${
                deltaStyles[deltaDirection] || deltaStyles.neutral
              }`}
            >
              <DeltaIcon className="h-3 w-3" strokeWidth={2} />
              {delta}
            </span>
          ) : null}
          {caption ? <span className="text-xs text-ink-muted">{caption}</span> : null}
        </div>
      ) : null}
    </article>
  );
}
