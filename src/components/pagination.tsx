interface PaginationProps {
  total: number;
  limit: number;
  offset: number;
  onPageChange: (newOffset: number) => void;
}

export function Pagination({ total, limit, offset, onPageChange }: PaginationProps) {
  if (total <= limit) return null;

  const currentPage = Math.floor(offset / limit) + 1;
  const totalPages = Math.ceil(total / limit);
  const hasPrev = offset > 0;
  const hasNext = offset + limit < total;

  const btnBase = 'rounded-lg border border-border px-3 py-1.5 text-sm font-medium transition-colors';
  const btnActive = `${btnBase} text-text-secondary hover:bg-surface-secondary`;
  const btnDisabled = `${btnBase} text-text-muted cursor-not-allowed opacity-50`;

  return (
    <div className="flex items-center justify-between border-t border-border pt-4">
      <p className="text-sm text-text-muted">
        {offset + 1}–{Math.min(offset + limit, total)} of {total}
      </p>
      <div className="flex items-center gap-3">
        <button
          aria-label="Previous"
          disabled={!hasPrev}
          onClick={() => onPageChange(offset - limit)}
          className={hasPrev ? btnActive : btnDisabled}
        >
          Previous
        </button>
        <span className="text-sm text-text-secondary">Page {currentPage} of {totalPages}</span>
        <button
          aria-label="Next"
          disabled={!hasNext}
          onClick={() => onPageChange(offset + limit)}
          className={hasNext ? btnActive : btnDisabled}
        >
          Next
        </button>
      </div>
    </div>
  );
}
