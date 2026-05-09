'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useCollections, useDeleteCollection } from '@/hooks/use-collections';
import { CollectionTable } from '@/components/collection-table';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { ErrorBanner } from '@/components/error-banner';

export default function CollectionsPage() {
  const [offset, setOffset] = useState(0);
  const limit = 50;
  const { data, isLoading, isError, error } = useCollections(limit, offset);
  const deleteCollection = useDeleteCollection();
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const collections = data?.data ?? [];
  const total = data?.total ?? 0;

  function handleDelete(id: string) {
    setConfirmDeleteId(id);
  }

  return (
    <div className="flex-1 overflow-auto p-6">
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-text-primary">Collections</h1>
          <p className="mt-1 text-sm text-text-secondary">Manage your knowledge base collections</p>
        </div>
        <Link href="/collections/new" className="rounded-lg bg-brain-600 px-4 py-2 text-sm font-medium text-white hover:bg-brain-500 transition-colors">
          New Collection
        </Link>
      </div>

      {isError && (
        <ErrorBanner
          title="Failed to load collections"
          message={error instanceof Error ? error.message : 'Unknown error'}
          variant="error"
        />
      )}

      <CollectionTable collections={collections} isLoading={isLoading} onDelete={handleDelete} />
      <ConfirmDialog
        isOpen={confirmDeleteId !== null}
        title="Delete Collection"
        message="Are you sure you want to delete this collection? This cannot be undone."
        confirmLabel="Delete"
        variant="error"
        onConfirm={() => { if (confirmDeleteId) deleteCollection.mutate({ id: confirmDeleteId }); setConfirmDeleteId(null); }}
        onCancel={() => setConfirmDeleteId(null)}
      />

      {total > limit && (
        <div className="flex items-center justify-between">
          <p className="text-sm text-text-muted">
            Showing {offset + 1}-{Math.min(offset + limit, total)} of {total}
          </p>
          <div className="flex gap-2">
            <button
              onClick={() => setOffset(Math.max(0, offset - limit))}
              disabled={offset === 0}
              className="rounded-lg border border-border px-3 py-1.5 text-sm disabled:opacity-50"
            >
              Previous
            </button>
            <button
              onClick={() => setOffset(offset + limit)}
              disabled={offset + limit >= total}
              className="rounded-lg border border-border px-3 py-1.5 text-sm disabled:opacity-50"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
    </div>
  );
}
