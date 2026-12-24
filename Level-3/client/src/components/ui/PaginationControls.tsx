import type { PaginationMeta } from '@ransora/shared';

import { Button } from './Button';

export interface PaginationControlsProps {
  readonly meta: PaginationMeta;
  readonly onPageChange: (nextPage: number) => void;
  readonly isLoading?: boolean;
}

export function PaginationControls({
  meta,
  onPageChange,
  isLoading = false,
}: PaginationControlsProps) {
  const totalPages = Math.max(1, meta.totalPages);
  const currentPage = Math.min(Math.max(1, meta.page), totalPages);
  const startIndex = meta.total === 0 ? 0 : meta.offset + 1;
  const endIndex = meta.total === 0 ? 0 : meta.offset + meta.count;

  return (
    <div className="pagination-bar" aria-label="Pagination controls">
      <span className="form-hint">
        Showing {startIndex}–{endIndex} of {meta.total} item{meta.total === 1 ? '' : 's'}
      </span>
      <div className="pagination-controls">
        <Button
          variant="secondary"
          size="sm"
          disabled={isLoading || currentPage <= 1}
          onClick={() => onPageChange(currentPage - 1)}
        >
          Previous
        </Button>
        <span className="form-hint">
          Page {currentPage} of {totalPages}
        </span>
        <Button
          variant="secondary"
          size="sm"
          disabled={isLoading || !meta.hasMore}
          onClick={() => onPageChange(currentPage + 1)}
        >
          Next
        </Button>
      </div>
    </div>
  );
}
