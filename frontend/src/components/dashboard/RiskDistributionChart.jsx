import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

function CustomTooltip({ active, payload }) {
  if (!active || !payload || payload.length === 0) {
    return null;
  }

  const item = payload[0].payload;

  return (
    <div className="rounded-md border border-line bg-surface px-3 py-2 text-xs shadow-popover">
      <p className="font-semibold text-ink">{item.tier}</p>
      <p className="mt-1 tabular-nums text-ink-secondary">
        {item.count.toLocaleString()} applications ({item.share}%)
      </p>
    </div>
  );
}

export function RiskDistributionChart({ data }) {
  return (
    <section className="flex h-full flex-col rounded-lg border border-line bg-surface p-5 shadow-card">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-semibold text-ink">Risk Tier Distribution</h2>
          <p className="mt-0.5 text-xs text-ink-muted">
            Portfolio breakdown across sample applications
          </p>
        </div>
        <span className="shrink-0 rounded border border-line bg-canvas px-2 py-0.5 text-[11px] font-medium text-ink-muted">
          Sample Data
        </span>
      </div>

      <div className="mt-5 h-[220px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 6, right: 8, left: -18, bottom: 0 }} barSize={38}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#ECE9E2" />
            <XAxis
              dataKey="tier"
              tick={{ fill: '#4B5563', fontSize: 12 }}
              axisLine={{ stroke: '#E5E2DC' }}
              tickLine={false}
            />
            <YAxis
              tick={{ fill: '#6B7280', fontSize: 12 }}
              axisLine={false}
              tickLine={false}
              allowDecimals={false}
            />
            <Tooltip content={<CustomTooltip />} cursor={{ fill: '#F7F6F2' }} />
            <Bar dataKey="count" radius={[4, 4, 0, 0]}>
              {data.map((entry) => (
                <Cell key={entry.key} fill={entry.color} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 border-t border-line pt-4 sm:grid-cols-4">
        {data.map((item) => (
          <div key={item.key} className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: item.color }}
                aria-hidden="true"
              />
              <span className="truncate text-xs text-ink-secondary">{item.tier}</span>
            </div>
            <p className="mt-1 text-sm font-semibold tabular-nums text-ink">
              {item.count.toLocaleString()}
              <span className="ml-1 text-xs font-normal text-ink-muted">({item.share}%)</span>
            </p>
          </div>
        ))}
      </div>
    </section>
  );
}
