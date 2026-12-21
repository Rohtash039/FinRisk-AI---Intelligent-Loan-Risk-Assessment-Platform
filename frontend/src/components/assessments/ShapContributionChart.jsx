import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

function CustomTooltip({ active, payload }) {
  if (!active || !payload || payload.length === 0) return null;
  const item = payload[0].payload;
  const increases = item.shapValue >= 0;

  return (
    <div className="rounded-xl border border-line bg-surface p-3 text-xs shadow-popover">
      <p className="font-semibold text-ink">{item.displayName}</p>
      <p className="mt-1 text-ink-secondary">
        Input value: <strong className="text-ink tabular-nums">{String(item.featureValue)}</strong>
      </p>
      <p
        className={`mt-1 font-semibold tabular-nums ${
          increases ? 'text-risk-high' : 'text-kpi-green'
        }`}
      >
        SHAP: {increases ? '+' : ''}
        {item.shapValue.toFixed(4)} ({increases ? 'increases risk' : 'decreases risk'})
      </p>
    </div>
  );
}

export function ShapContributionChart({ contributions = [], height = 310 }) {
  if (!contributions || contributions.length === 0) {
    return (
      <div className="flex h-48 items-center justify-center rounded-xl border border-dashed border-line-strong bg-canvas text-xs text-ink-muted">
        No SHAP contribution data available.
      </div>
    );
  }

  const ordered = [...contributions].sort((a, b) => b.absShapValue - a.absShapValue);

  return (
    <div className="w-full" style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={ordered}
          layout="vertical"
          margin={{ top: 6, right: 24, left: 24, bottom: 6 }}
          barSize={18}
        >
          <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#E9EDF2" />
          <XAxis
            type="number"
            tick={{ fill: '#64748B', fontSize: 11 }}
            axisLine={{ stroke: '#E5E7EB' }}
            tickLine={false}
          />
          <YAxis
            type="category"
            dataKey="displayName"
            width={170}
            tick={{ fill: '#334155', fontSize: 12 }}
            axisLine={false}
            tickLine={false}
          />
          <ReferenceLine x={0} stroke="#475569" strokeWidth={1.2} />
          <Tooltip content={<CustomTooltip />} cursor={{ fill: '#F5F7FA' }} />
          <Bar dataKey="shapValue" radius={[3, 3, 3, 3]}>
            {ordered.map((entry) => (
              <Cell
                key={entry.featureName}
                fill={entry.shapValue >= 0 ? '#DC2626' : '#16A34A'}
              />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
