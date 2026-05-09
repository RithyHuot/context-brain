'use client';
import { useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { useDocument, useUpdateDocument, useDeleteDocument, useDocumentChunks } from '@/hooks/use-documents';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { ErrorBanner } from '@/components/error-banner';
import { DOCUMENT_STATUSES } from '@/lib/constants';

type Tab = 'overview' | 'chunks';

export default function DocumentDetailPage() {
  const { id: collectionId, documentId } = useParams<{ id: string; documentId: string }>();
  const router = useRouter();
  const [tab, setTab] = useState<Tab>('overview');
  const [editing, setEditing] = useState(false);
  const [editContent, setEditContent] = useState('');
  const [editName, setEditName] = useState('');
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  const { data: doc, isLoading, isError } = useDocument(documentId);
  const { data: chunksData } = useDocumentChunks(documentId);
  const updateDocument = useUpdateDocument(collectionId);
  const deleteDocument = useDeleteDocument(collectionId);

  if (isLoading) {
    return (
      <div className="flex-1 overflow-auto p-6">
        <div className="animate-pulse space-y-4">
          <div className="h-8 w-64 bg-surface-tertiary rounded" />
          <div className="h-40 bg-surface-tertiary rounded-lg" />
        </div>
      </div>
    );
  }

  if (isError || !doc) {
    return (
      <div className="flex-1 overflow-auto p-6">
        <ErrorBanner title="Not found" message="Document not found." variant="error" />
      </div>
    );
  }

  const statusInfo = DOCUMENT_STATUSES[doc.status] ?? { label: doc.status, color: 'text-text-muted' };
  const chunks = chunksData?.data ?? [];

  const handleStartEdit = () => {
    setEditContent(doc.content ?? '');
    setEditName(doc.name);
    setEditing(true);
  };

  const handleSaveEdit = async () => {
    await updateDocument.mutateAsync({
      id: documentId,
      payload: { name: editName, content: editContent },
    });
    setEditing(false);
  };

  const handleDelete = async () => {
    await deleteDocument.mutateAsync(documentId);
    router.push(`/collections/${collectionId}`);
  };

  return (
    <div className="flex-1 overflow-auto p-6">
      <div className="space-y-6">
        <nav className="flex items-center gap-2 text-sm text-text-secondary">
          <Link href={`/collections/${collectionId}`} className="hover:text-text-primary">
            Collection
          </Link>
          <span>/</span>
          <span className="text-text-primary font-medium truncate max-w-xs">{doc.name}</span>
        </nav>

        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-text-primary break-all">{doc.name}</h1>
            <div className="mt-1 flex items-center gap-3 text-sm text-text-secondary">
              <span className={statusInfo.color}>{statusInfo.label}</span>
              <span>·</span>
              <span>{doc.mimeType}</span>
              <span>·</span>
              <span>{doc.tokenCount ? `${doc.tokenCount.toLocaleString()} tokens` : 'tokens unknown'}</span>
            </div>
            {doc.errorMessage && <p className="mt-2 text-sm text-error">{doc.errorMessage}</p>}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {!editing && (
              <button
                onClick={handleStartEdit}
                className="rounded-lg border border-border px-3 py-1.5 text-sm font-medium text-text-secondary hover:bg-surface-secondary"
              >
                Edit
              </button>
            )}
            <button
              onClick={() => setShowDeleteConfirm(true)}
              className="rounded-lg border border-error/30 px-3 py-1.5 text-sm font-medium text-error hover:bg-error/10"
            >
              Delete
            </button>
          </div>
        </div>

        <div className="flex border-b border-border">
          {(['overview', 'chunks'] as Tab[]).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`px-4 py-2 text-sm font-medium capitalize border-b-2 -mb-px transition-colors ${
                tab === t
                  ? 'border-brain-500 text-brain-500'
                  : 'border-transparent text-text-secondary hover:text-text-primary'
              }`}
            >
              {t === 'chunks' ? `Chunks (${chunksData?.total ?? '…'})` : 'Overview'}
            </button>
          ))}
        </div>

        {tab === 'overview' && (
          <div className="space-y-4">
            {editing ? (
              <div className="space-y-3">
                <div>
                  <label className="block text-sm font-medium text-text-primary mb-1">Name</label>
                  <input
                    type="text"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-brain-500"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-text-primary mb-1">Content</label>
                  <textarea
                    value={editContent}
                    onChange={(e) => setEditContent(e.target.value)}
                    rows={20}
                    className="w-full rounded-lg border border-border bg-surface px-3 py-2 font-mono text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-brain-500"
                  />
                </div>
                {updateDocument.isError && (
                  <p className="text-sm text-error">
                    Save failed: {updateDocument.error instanceof Error ? updateDocument.error.message : 'Unknown error'}
                  </p>
                )}
                <div className="flex gap-2">
                  <button
                    onClick={handleSaveEdit}
                    disabled={updateDocument.isPending}
                    className="rounded-lg bg-brain-600 px-4 py-2 text-sm font-medium text-white hover:bg-brain-500 disabled:opacity-50"
                  >
                    {updateDocument.isPending ? 'Saving…' : 'Save'}
                  </button>
                  <button
                    onClick={() => setEditing(false)}
                    className="rounded-lg border border-border px-4 py-2 text-sm font-medium text-text-secondary hover:bg-surface-secondary"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <pre className="overflow-auto rounded-lg border border-border bg-surface p-4 text-sm font-mono text-text-primary whitespace-pre-wrap break-all max-h-[60vh]">
                {doc.content || <span className="text-text-muted italic">No content</span>}
              </pre>
            )}
          </div>
        )}

        {tab === 'chunks' && (
          <div className="space-y-3">
            {chunks.length === 0 ? (
              <p className="text-sm text-text-muted">No chunks yet. Index this document to generate chunks.</p>
            ) : (
              chunks.map((chunk) => (
                <div key={chunk.id} className="rounded-lg border border-border bg-surface p-4 space-y-2">
                  <div className="flex items-center justify-between text-xs text-text-muted">
                    <span>Chunk {chunk.chunkIndex + 1}</span>
                    <span>{chunk.tokenCount ? `${chunk.tokenCount} tokens` : ''}</span>
                  </div>
                  <pre className="text-sm font-mono text-text-primary whitespace-pre-wrap break-all">
                    {chunk.content}
                  </pre>
                </div>
              ))
            )}
          </div>
        )}

        <ConfirmDialog
          isOpen={showDeleteConfirm}
          title="Delete document"
          message={`"${doc.name}" will be permanently deleted along with all its chunks.`}
          confirmLabel="Delete"
          onConfirm={handleDelete}
          onCancel={() => setShowDeleteConfirm(false)}
        />
      </div>
    </div>
  );
}
