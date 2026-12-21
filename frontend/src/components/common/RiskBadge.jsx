const RISK_CONFIG = {
  low: {
    label: 'Low Risk',
    dot: 'bg-risk-low',
    className: 'bg-risk-low-bg text-risk-low border-risk-low-border',
  },
  moderate: {
    label: 'Moderate Risk',
    dot: 'bg-risk-moderate',
    className: 'bg-risk-moderate-bg text-risk-moderate border-risk-moderate-border',
  },
  high: {
    label: 'High Risk',
    dot: 'bg-risk-high',
    className: 'bg-risk-high-bg text-risk-high border-risk-high-border',
  },
  pending: {
    label: 'Pending',
    dot: 'bg-risk-pending',
    className: 'bg-risk-pending-bg text-risk-pending border-risk-pending-border',
  },
};

export function RiskBadge({ tier = 'pending', label = null }) {
  const normalized = String(tier).toLowerCase();
  const config = RISK_CONFIG[normalized] || RISK_CONFIG.pending;

  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded border px-2 py-0.5 text-xs font-medium ${config.className}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${config.dot}`} aria-hidden="true" />
      {label || config.label}
    </span>
  );
}
