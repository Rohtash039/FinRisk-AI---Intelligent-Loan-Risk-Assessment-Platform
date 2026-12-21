import { EmptyState } from './EmptyState';
import { LoadingState } from './LoadingState';

export function DataTable({
  columns,
  data,
  rowKey = 'id',
  loading = false,
  emptyTitle = 'No records found',
  emptyDescription = 'There are no items matching the current view.',
  emptyAction = null,
}) {
  if (loading) {
    return (
      <div className="rounded-lg border border-line bg-surface shadow-card">
        <LoadingState label="Loading records..." compact />
      </div>
    );
  }

  if (!data || data.length === 0) {
    return (
      <div className="rounded-lg border border-line bg-surface shadow-card">
        <EmptyState
          title={emptyTitle}
          description={emptyDescription}
          action={emptyAction}
          compact
        />
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-lg border border-line bg-surface shadow-card">
      <div className="overflow-x-auto">
        <table className="min-w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-line bg-canvas/70">
              {columns.map((column) => (
                <th
                  key={column.key}
                  scope="col"
                  className={`whitespace-nowrap px-4 py-3 text-[11px] font-semibold uppercase tracking-wider text-ink-muted ${
                    column.align === 'right' ? 'text-right' : 'text-left'
                  } ${column.className || ''}`}
                >
                  {column.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {data.map((row, rowIndex) => {
              const key = typeof rowKey === 'function' ? rowKey(row, rowIndex) : row[rowKey] ?? rowIndex;
              return (
                <tr
                  key={key}
                  className="transition-colors hover:bg-canvas/60"
                >
                  {columns.map((column) => (
                    <td
                      key={column.key}
                      className={`whitespace-nowrap px-4 py-3.5 text-sm text-ink ${
                        column.align === 'right' ? 'text-right' : 'text-left'
                      } ${column.cellClassName || ''}`}
                    >
                      {column.render ? column.render(row) : row[column.key]}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
