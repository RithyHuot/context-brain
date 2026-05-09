'use client';
import { useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { useCollection, useCollectionStats, useDeleteCollection } from '@/hooks/use-collections';
import { useDocuments, useUploadDocument, useDeleteDocument } from '@/hooks/use-documents';
import {
  useIndexingStatus,
  useTriggerIndex,
  useTriggerFullReindex,
  useCancelIndexing,
  useClearIndexCache,
} from '@/hooks/use-indexing';
import { useSSE } from '@/hooks/use-sse';
import { StatsCard } from '@/components/stats-card';
import { DocumentTable } from '@/components/document-table';
import { DocumentUpload } from '@/components/document-upload';
import { IndexingProgressBar } from '@/components/indexing-progress-bar';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { ErrorBanner } from '@/components/error-banner';
import { Pagination } from '@/components/pagination';
import { ApiClientError } from '@/lib/api-client';
import { formatRelativeTime } from '@/lib/utils';

const PAGE_SIZE = 50;

export default function CollectionDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [showFullReindexConfirm, setShowFullReindexConfirm] = useState(false);
  const [showClearCacheConfirm, setShowClearCacheConfirm] = useState(false);
  const [showForceDeleteConfirm, setShowForceDeleteConfirm] = useState(false);
  const [docsOffset, setDocsOffset] = useState(0);
  const [docTypeFilter, setDocTypeFilter] = useState<string | undefined>(undefined);
  const { data: collection, isLoading: loadingCollection } = useCollection(id);
  const { data: stats } = useCollectionStats(id);
  const { data: docsData, isLoading: loadingDocs } = useDocuments(id, {
    limit: PAGE_SIZE,
    offset: docsOffset,
    documentType: docTypeFilter,
  });
  const { data: indexing } = useIndexingStatus(id);
  const triggerIndex = useTriggerIndex(id);
  const triggerFullReindex = useTriggerFullReindex(id);
  const cancelIndexing = useCancelIndexing(id);
  const clearIndexCache = useClearIndexCache(id);
  const deleteCollection = useDeleteCollection();
  const uploadDocument = useUploadDocument(id);
  const deleteDocument = useDeleteDocument(id);
  const sse = useSSE(id);

  // Prefer live SSE data when active, fall back to polled status.
  // Show 'queued' optimistically right after triggering while the worker hasn't started yet.
  const hasPendingTrigger = triggerIndex.isSuccess || triggerFullReindex.isSuccess;
  const polledStatus = (indexing?.status ?? 'idle') as 'idle' | 'queued' | 'processing' | 'completed' | 'failed';
  const indexingStatus =
    sse.indexing.status !== 'idle' ? sse.indexing.status
    : polledStatus !== 'idle' ? polledStatus
    : hasPendingTrigger ? 'queued'
    : 'idle';
  const filesProcessed = sse.indexing.status !== 'idle' ? sse.indexing.filesProcessed : (indexing?.filesProcessed ?? 0);
  const totalFiles = sse.indexing.status !== 'idle' ? sse.indexing.totalFiles : (indexing?.filesDiscovered ?? 0);

  const documents = docsData?.data ?? [];
  const totalDocs = docsData?.total ?? 0;
  const isIndexing = indexingStatus === 'processing' || indexingStatus === 'queued';

  if (loadingCollection) {
    return (
      <div className="flex-1 overflow-auto p-6">
      <div className="animate-pulse space-y-6">
        <div className="h-8 w-64 bg-surface-tertiary rounded" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          {[1, 2, 3].map((i) => <div key={i} className="h-24 bg-surface-tertiary rounded-xl" />)}
        </div>
        <div className="h-40 bg-surface-tertiary rounded-lg" />
        <div className="h-64 bg-surface-tertiary rounded-lg" />
      </div>
      </div>
    );
  }

  if (!collection) {
    return <ErrorBanner title="Not found" message="Collection not found" variant="error" />;
  }

  return (
    <div className="flex-1 overflow-auto p-6">
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-text-primary">{collection.name}</h1>
          {collection.description && <p className="mt-1 text-sm text-text-secondary">{collection.description}</p>}
        </div>
        <div className="flex gap-2">
          <Link href={`/collections/${id}/search`} className="rounded-lg border border-border px-4 py-2 text-sm font-medium text-text-secondary hover:bg-surface-tertiary">Explore</Link>
          <Link href={`/collections/${id}/edit`} className="rounded-lg border border-border px-4 py-2 text-sm font-medium text-text-secondary hover:bg-surface-tertiary">Settings</Link>
          <button
            onClick={() => setShowClearCacheConfirm(true)}
            disabled={clearIndexCache.isPending}
            className="rounded-lg border border-border px-4 py-2 text-sm font-medium text-text-secondary hover:bg-surface-tertiary disabled:opacity-50"
          >
            {clearIndexCache.isPending ? 'Clearing…' : 'Clear cache'}
          </button>
          <button
            onClick={() => setShowForceDeleteConfirm(true)}
            className="rounded-lg border border-error/30 px-4 py-2 text-sm font-medium text-error hover:bg-error/10"
          >
            Force delete
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatsCard label="Documents" value={stats?.totalDocuments ?? '...'} />
        <StatsCard label="Chunks" value={stats?.totalChunks ?? '...'} />
        <StatsCard label="Last Synced" value={formatRelativeTime(stats?.lastSyncedAt ?? null)} compact />
      </div>

      <div className="rounded-lg border border-border bg-surface p-6 shadow-sm">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-semibold text-text-primary">Indexing</h2>
            {sse.isConnected && (
              <span className="inline-flex items-center gap-1 rounded-full bg-success/10 px-2 py-0.5 text-xs text-success">
                <span className="h-1.5 w-1.5 rounded-full bg-success" />
                Live
              </span>
            )}
          </div>
          <div className="flex gap-2">
            {isIndexing ? (
              <button onClick={() => cancelIndexing.mutate()} disabled={cancelIndexing.isPending} className="rounded-lg border border-error/30 px-3 py-1.5 text-sm font-medium text-error hover:bg-error/5 disabled:opacity-50">Cancel</button>
            ) : (
              <>
                <button onClick={() => triggerIndex.mutate()} disabled={triggerIndex.isPending} className="rounded-lg bg-brain-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brain-500 disabled:opacity-50 transition-colors">Index</button>
                <button onClick={() => setShowFullReindexConfirm(true)} disabled={triggerFullReindex.isPending} className="rounded-lg border border-border px-3 py-1.5 text-sm font-medium text-text-secondary hover:bg-surface-tertiary disabled:opacity-50">Full Re-index</button>
              </>
            )}
          </div>
        </div>
        {triggerIndex.isError && (
          <ErrorBanner
            title="Cannot start indexing"
            message={
              triggerIndex.error instanceof ApiClientError && triggerIndex.error.status === 409
                ? 'Indexing is already in progress for this collection. Wait for it to complete or cancel it.'
                : triggerIndex.error instanceof Error
                ? triggerIndex.error.message
                : 'Unknown error'
            }
            variant="warning"
          />
        )}
        <IndexingProgressBar
          status={indexingStatus}
          filesProcessed={filesProcessed}
          totalFiles={totalFiles}
          failedFiles={indexing?.failedFiles}
        />
      </div>

      <div className="rounded-lg border border-border bg-surface p-6 shadow-sm">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold text-text-primary">Documents</h2>
        </div>
        <div className="flex flex-wrap gap-2 mb-4">
          {(['all', 'code', 'markdown', 'text', 'other'] as const).map((type) => {
            const active = type === 'all' ? !docTypeFilter : docTypeFilter === type;
            return (
              <button
                key={type}
                onClick={() => {
                  setDocTypeFilter(type === 'all' ? undefined : type);
                  setDocsOffset(0);
                }}
                className={`rounded-full px-3 py-1 text-xs font-medium capitalize transition-colors ${
                  active
                    ? 'bg-brain-600 text-white'
                    : 'border border-border text-text-secondary hover:bg-surface-tertiary'
                }`}
              >
                {type}
              </button>
            );
          })}
        </div>
        <DocumentTable documents={documents} onDelete={(docId) => deleteDocument.mutate(docId)} isLoading={loadingDocs} />
        <div className="mt-4">
          <Pagination
            total={totalDocs}
            limit={PAGE_SIZE}
            offset={docsOffset}
            onPageChange={setDocsOffset}
          />
        </div>
      </div>

      <div className="rounded-lg border border-border bg-surface p-6 shadow-sm">
        <h2 className="text-lg font-semibold text-text-primary mb-4">Upload Documents</h2>
        <DocumentUpload onUpload={(file) => uploadDocument.mutate(file)} isUploading={uploadDocument.isPending} />
        {uploadDocument.isError && (
          <div className="text-sm text-error mt-2">
            Upload failed: {uploadDocument.error instanceof Error ? uploadDocument.error.message : 'Unknown error'}
          </div>
        )}
        {uploadDocument.isSuccess && !uploadDocument.isPending && (
          <div className="text-sm text-success mt-2">
            Uploaded — processing queued. The document appears above and moves from <span className="font-medium">unprocessed</span> to <span className="font-medium">completed</span> as it finishes.
          </div>
        )}
      </div>

      <ConfirmDialog
        isOpen={showFullReindexConfirm}
        title="Full Re-index"
        message="This will re-embed all documents in this collection. Existing search results will be unavailable until re-indexing completes."
        confirmLabel="Re-index"
        variant="warning"
        onConfirm={() => { triggerFullReindex.mutate(); setShowFullReindexConfirm(false); }}
        onCancel={() => setShowFullReindexConfirm(false)}
      />

      <ConfirmDialog
        isOpen={showClearCacheConfirm}
        title="Clear index cache"
        message="Deletes the SQLite index and re-queues all documents for re-embedding. Search results will be unavailable until re-indexing completes."
        confirmLabel="Clear cache"
        variant="warning"
        onConfirm={async () => {
          await clearIndexCache.mutateAsync();
          setShowClearCacheConfirm(false);
        }}
        onCancel={() => setShowClearCacheConfirm(false)}
      />

      <ConfirmDialog
        isOpen={showForceDeleteConfirm}
        title="Force delete collection"
        message={`Cancels any active indexing and permanently deletes "${collection.name}" along with all its documents and chunks.`}
        confirmLabel="Force delete"
        variant="error"
        onConfirm={async () => {
          await deleteCollection.mutateAsync({ id, force: true });
          router.push('/');
        }}
        onCancel={() => setShowForceDeleteConfirm(false)}
      />
    </div>
    </div>
  );
}
