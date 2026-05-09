import Link from 'next/link';
import type { Collection } from '@/lib/types';
import { formatRelativeTime } from '@/lib/utils';

interface CollectionTableProps {
  collections: Collection[];
  isLoading: boolean;
  onDelete?: (id: string) => void;
}

export function CollectionTable({ collections, isLoading, onDelete }: CollectionTableProps) {
  if (isLoading) {
    return (
      <div className="space-y-3">
        {[1, 2, 3].map((i) => <div key={i} data-testid="skeleton-row" className="h-16 animate-pulse rounded-lg bg-surface-tertiary" />)}
      </div>
    );
  }

  if (collections.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-border-strong p-12 text-center">
        <p className="text-text-secondary">No collections found</p>
        <p className="mt-1 text-sm text-text-muted">Create your first collection to get started</p>
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-lg border border-border bg-surface shadow-sm">
      <table className="min-w-full divide-y divide-border">
        <thead className="bg-surface-secondary">
          <tr>
            <th className="px-6 py-3 text-left text-xs font-medium uppercase tracking-wider text-text-muted">Name</th>
            <th className="px-6 py-3 text-left text-xs font-medium uppercase tracking-wider text-text-muted">Source</th>
            <th className="px-6 py-3 text-left text-xs font-medium uppercase tracking-wider text-text-muted">Strategy</th>
            <th className="px-6 py-3 text-left text-xs font-medium uppercase tracking-wider text-text-muted">Last Synced</th>
            {onDelete && <th className="px-6 py-3 text-right text-xs font-medium uppercase tracking-wider text-text-muted">Actions</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {collections.map((collection) => (
            <tr key={collection.id} className="hover:bg-surface-secondary transition-colors">
              <td className="px-6 py-4">
                <Link href={`/collections/${collection.id}`} className="font-medium text-brain-400 hover:text-brain-300 transition-colors">{collection.name}</Link>
                {collection.description && <p className="mt-0.5 text-sm text-text-muted">{collection.description}</p>}
              </td>
              <td className="px-6 py-4 text-sm text-text-secondary">{collection.sourcePath ?? 'Uploads'}</td>
              <td className="px-6 py-4 text-sm text-text-secondary">{collection.chunkingConfig.strategy}</td>
              <td className="px-6 py-4 text-sm text-text-muted">{formatRelativeTime(collection.lastSyncedAt)}</td>
              {onDelete && (
                <td className="px-6 py-4 text-right">
                  <div className="flex items-center justify-end gap-2">
                    <Link href={`/collections/${collection.id}/edit`} className="rounded-md px-2.5 py-1.5 text-sm text-text-secondary hover:bg-surface-tertiary">Edit</Link>
                    <button onClick={() => onDelete(collection.id)} aria-label="Delete collection" className="rounded-md px-2.5 py-1.5 text-sm text-error hover:bg-error/5">Delete</button>
                  </div>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
