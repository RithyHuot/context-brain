'use client';
import { useState, useRef } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useCollection, useUpdateCollection } from '@/hooks/use-collections';
import { CollectionForm } from '@/components/collection-form';
import type { CollectionFormHandle } from '@/components/collection-form';
import { ReindexConfirmDialog } from '@/components/reindex-confirm-dialog';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { ErrorBanner } from '@/components/error-banner';
import type { ChunkingConfig } from '@/lib/types';

export default function EditCollectionPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { data: collection, isLoading } = useCollection(id);
  const updateCollection = useUpdateCollection(id);
  const formRef = useRef<CollectionFormHandle>(null);
  const [showReindexDialog, setShowReindexDialog] = useState(false);
  const [pendingModelChange, setPendingModelChange] = useState<{ old: string; new: string } | null>(null);
  const [showStrategyReindexDialog, setShowStrategyReindexDialog] = useState(false);
  const [pendingStrategyChange, setPendingStrategyChange] = useState<{ old: string; new: string } | null>(null);

  if (isLoading) {
    return <div className="flex-1 overflow-auto p-6"><div className="animate-pulse space-y-4"><div className="h-8 w-48 bg-surface-tertiary rounded" /><div className="h-96 bg-surface-tertiary rounded" /></div></div>;
  }

  if (!collection) {
    return <ErrorBanner title="Not found" message="Collection not found" variant="error" />;
  }

  function handleEmbeddingModelChange(oldModel: string, newModel: string): boolean {
    if (oldModel !== newModel) {
      setPendingModelChange({ old: oldModel, new: newModel });
      setShowReindexDialog(true);
      return false;
    }
    return true;
  }

  function handleChunkingStrategyChange(oldStrategy: string, newStrategy: string): boolean {
    if (oldStrategy !== newStrategy) {
      setPendingStrategyChange({ old: oldStrategy, new: newStrategy });
      setShowStrategyReindexDialog(true);
      return false;
    }
    return true;
  }

  return (
    <div className="flex-1 overflow-auto p-6">
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-text-primary">Edit Collection</h1>
        <p className="mt-1 text-sm text-text-secondary">{collection.name}</p>
      </div>
      {updateCollection.isError && (
        <ErrorBanner title="Failed to update collection" message={updateCollection.error instanceof Error ? updateCollection.error.message : 'Unknown error'} variant="error" />
      )}
      <div className="rounded-lg border border-border bg-surface p-6 shadow-sm">
        <CollectionForm
          ref={formRef}
          mode="edit"
          initialValues={{ name: collection.name, description: collection.description ?? '', sourcePath: collection.sourcePath ?? '', chunkingConfig: collection.chunkingConfig, embeddingModel: collection.embeddingModel }}
          onSubmit={(values) => { updateCollection.mutate(values, { onSuccess: () => { router.push(`/collections/${id}`); } }); }}
          isSubmitting={updateCollection.isPending}
          onEmbeddingModelChange={handleEmbeddingModelChange}
          onChunkingStrategyChange={handleChunkingStrategyChange}
        />
      </div>
      <ReindexConfirmDialog
        isOpen={showReindexDialog}
        onConfirm={() => {
          if (pendingModelChange) {
            formRef.current?.applyEmbeddingModel(pendingModelChange.new);
          }
          setPendingModelChange(null);
          setShowReindexDialog(false);
        }}
        onCancel={() => { setShowReindexDialog(false); setPendingModelChange(null); }}
      />
      <ConfirmDialog
        isOpen={showStrategyReindexDialog}
        title="Re-index Required"
        message="Changing the chunking strategy will re-index all documents in this collection. Existing search results will be unavailable until re-indexing completes."
        confirmLabel="Change Strategy"
        variant="warning"
        onConfirm={() => {
          if (pendingStrategyChange) {
            formRef.current?.applyChunkingStrategy(pendingStrategyChange.new as ChunkingConfig['strategy']);
          }
          setPendingStrategyChange(null);
          setShowStrategyReindexDialog(false);
        }}
        onCancel={() => { setShowStrategyReindexDialog(false); setPendingStrategyChange(null); }}
      />
    </div>
    </div>
  );
}
