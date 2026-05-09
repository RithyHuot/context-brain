import type { IndexingStatus } from '@/lib/types';
import { classNames } from '@/lib/utils';

interface IndexingProgressBarProps {
  status: IndexingStatus;
  filesProcessed: number;
  totalFiles: number;
  failedFiles?: number;
}

const STATUS_LABELS: Record<IndexingStatus, string> = {
  idle: 'Ready to index',
  queued: 'Queued...',
  processing: 'Indexing...',
  completed: 'Indexing complete',
  failed: 'Indexing failed',
};

export function IndexingProgressBar({ status, filesProcessed, totalFiles, failedFiles }: IndexingProgressBarProps) {
  const percentage = totalFiles > 0 ? Math.round((filesProcessed / totalFiles) * 100) : 0;
  const isActive = status === 'processing' || status === 'queued';

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-sm">
        <span className={classNames('font-medium', status === 'completed' && 'text-success', status === 'failed' && 'text-error', isActive && 'text-brain-400', status === 'idle' && 'text-text-muted')}>
          {STATUS_LABELS[status]}
        </span>
        {isActive && <span className="text-text-muted">{filesProcessed} / {totalFiles} files</span>}
        {status === 'completed' && <span className="text-text-muted">{filesProcessed} files indexed</span>}
      </div>
      <div role="progressbar" aria-valuenow={percentage} aria-valuemin={0} aria-valuemax={100} className="h-2 overflow-hidden rounded-full bg-surface-tertiary">
        <div
          className={classNames('h-full rounded-full transition-all duration-500', status === 'completed' && 'bg-success', status === 'failed' && 'bg-error', isActive && 'bg-brain-500', status === 'idle' && 'bg-border-strong', isActive && 'animate-pulse')}
          style={{ width: `${status === 'idle' ? 0 : percentage}%` }}
        />
      </div>
      {failedFiles !== undefined && failedFiles > 0 && <p className="text-xs text-error">{failedFiles} file(s) failed</p>}
    </div>
  );
}
