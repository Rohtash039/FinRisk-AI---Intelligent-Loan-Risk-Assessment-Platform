const DOT_COLORS = {
  low: 'bg-risk-low',
  moderate: 'bg-risk-moderate',
  high: 'bg-risk-high',
  pending: 'bg-risk-pending',
  neutral: 'bg-navy-700',
};

export function ActivityFeed({ items }) {
  return (
    <section className="flex h-full flex-col rounded-lg border border-line bg-surface p-5 shadow-card">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-semibold text-ink">Recent Assessment Activity</h2>
          <p className="mt-0.5 text-xs text-ink-muted">Illustrative analyst event log</p>
        </div>
        <span className="shrink-0 rounded border border-line bg-canvas px-2 py-0.5 text-[11px] font-medium text-ink-muted">
          Sample Data
        </span>
      </div>

      <ol className="mt-5 flex-1 divide-y divide-line">
        {items.map((item) => (
          <li key={item.id} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
            <span
              className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${
                DOT_COLORS[item.type] || DOT_COLORS.neutral
              }`}
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-2">
                <p className="truncate text-[13.5px] font-medium text-ink">{item.title}</p>
                <span className="shrink-0 text-[11.5px] text-ink-muted">{item.time}</span>
              </div>
              <p className="mt-0.5 text-xs leading-relaxed text-ink-secondary">
                {item.description}
              </p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
