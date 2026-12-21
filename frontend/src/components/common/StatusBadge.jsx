import { STATUS_LABELS } from '../../utils/applicationConstants';

const STATUS_STYLES = {
  draft: {
    dot: 'bg-slate-400',
    className: 'border-slate-200 bg-slate-50 text-slate-700',
  },
  pending_review: {
    dot: 'bg-kpi-orange',
    className: 'border-amber-200 bg-amber-50 text-amber-800',
  },
  completed: {
    dot: 'bg-kpi-green',
    className: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  },
  withdrawn: {
    dot: 'bg-rose-500',
    className: 'border-rose-200 bg-rose-50 text-rose-700',
  },
};

export function StatusBadge({ status = 'draft' }) {
  const style = STATUS_STYLES[status] || STATUS_STYLES.draft;
  const label = STATUS_LABELS[status] || status;

  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium ${style.className}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${style.dot}`} aria-hidden="true" />
      {label}
    </span>
  );
}
