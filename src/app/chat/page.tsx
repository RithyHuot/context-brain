'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useConversations, useCreateConversation, useDeleteConversation } from '@/hooks/use-conversations';
import { useCollections } from '@/hooks/use-collections';
import { ConfirmDialog } from '@/components/confirm-dialog';

export default function ChatPage() {
  const router = useRouter();
  const { data: conversationsData, isLoading } = useConversations();
  const { data: collectionsData } = useCollections();
  const create = useCreateConversation();
  const remove = useDeleteConversation();
  const [selectedCollectionId, setSelectedCollectionId] = useState('');
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);

  const collections = collectionsData?.data ?? [];
  const conversations = conversationsData?.data ?? [];

  const handleNew = async () => {
    if (!selectedCollectionId) return;
    const conversation = await create.mutateAsync({ collectionId: selectedCollectionId });
    router.push(`/chat/${conversation.id}`);
  };

  return (
    <div className="flex-1 overflow-auto">
    <div className="flex flex-col gap-6 p-6 max-w-2xl mx-auto">
      <div>
        <h1 className="text-2xl font-semibold text-text-primary">Chat</h1>
        <p className="text-text-secondary text-sm mt-1">Ask questions about your indexed collections.</p>
      </div>
      <div className="flex gap-3 p-4 bg-surface-secondary rounded-xl border border-border">
        <select value={selectedCollectionId} onChange={(e) => setSelectedCollectionId(e.target.value)} className="flex-1 rounded-lg border border-border px-3 py-2 text-sm bg-surface text-text-primary focus:outline-none focus:ring-2 focus:ring-brain-500">
          <option value="">Select a collection...</option>
          {collections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <button onClick={handleNew} disabled={!selectedCollectionId || create.isPending} className="px-4 py-2 bg-brain-600 text-white rounded-lg text-sm hover:bg-brain-500 disabled:opacity-50 transition-colors">{create.isPending ? 'Creating...' : 'New Chat'}</button>
      </div>
      {isLoading ? (
        <p className="text-text-muted text-sm">Loading...</p>
      ) : conversations.length === 0 ? (
        <p className="text-text-muted text-sm">No conversations yet. Start one above.</p>
      ) : (
        <div className="flex flex-col gap-2">
          <h2 className="text-xs font-semibold text-text-secondary uppercase tracking-wide">Recent Chats</h2>
          {conversations.map((c) => (
            <div key={c.id} className="flex items-center gap-3 p-4 bg-surface rounded-xl border border-border hover:border-brain-300 transition-colors group">
              <button onClick={() => router.push(`/chat/${c.id}`)} className="flex-1 min-w-0 text-left">
                <p className="text-sm font-medium text-text-primary truncate">{c.title ?? 'Untitled Chat'}</p>
                <p className="text-xs text-text-muted mt-0.5">{new Date(c.updatedAt).toLocaleDateString()}</p>
              </button>
              <button onClick={() => setPendingDelete(c.id)} className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 p-1.5 rounded text-text-muted hover:text-error transition-opacity" aria-label="Delete conversation">
                <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4h6v2"/></svg>
              </button>
            </div>
          ))}
        </div>
      )}
      <ConfirmDialog
        isOpen={pendingDelete !== null}
        title="Delete conversation"
        message="This conversation and all its messages will be permanently deleted."
        confirmLabel="Delete"
        onConfirm={() => { if (pendingDelete) { remove.mutate(pendingDelete); setPendingDelete(null); } }}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
    </div>
  );
}
