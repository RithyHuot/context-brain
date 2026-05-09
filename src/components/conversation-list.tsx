'use client';
import { useConversations, useCreateConversation, useDeleteConversation } from '@/hooks/use-conversations';

interface ConversationListProps {
  collectionId: string;
  selectedId?: string;
  onSelect: (id: string) => void;
}

export function ConversationList({ collectionId, selectedId, onSelect }: ConversationListProps) {
  const { data, isLoading } = useConversations(collectionId);
  const create = useCreateConversation();
  const remove = useDeleteConversation();

  const handleNew = async () => {
    const conversation = await create.mutateAsync({ collectionId });
    onSelect(conversation.id);
  };

  if (isLoading) return <div className="p-4 text-text-muted text-sm">Loading...</div>;

  const items = data?.data ?? [];
  return (
    <div className="flex flex-col h-full">
      <div className="p-2.5 border-b border-border">
        <button onClick={handleNew} disabled={create.isPending} className="w-full px-3 py-2 text-xs font-medium bg-brain-600 text-white rounded-lg hover:bg-brain-500 disabled:opacity-50 transition-colors">New Chat</button>
      </div>
      <div className="flex-1 overflow-y-auto">
        {items.length === 0 ? (
          <p className="p-4 text-text-muted text-sm">No conversations yet.</p>
        ) : (
          items.map((c) => (
            <div key={c.id} role="button" tabIndex={0} onClick={() => onSelect(c.id)} onKeyDown={(e) => e.key === 'Enter' && onSelect(c.id)}
              className={`flex items-center justify-between px-3 py-2 cursor-pointer hover:bg-surface-tertiary group ${c.id === selectedId ? 'bg-brain-500/10 border-l-2 border-brain-400' : 'border-l-2 border-transparent'}`}>
              <span className="text-sm text-text-primary truncate flex-1">{c.title ?? 'Untitled Chat'}</span>
              <button onClick={(e) => { e.stopPropagation(); remove.mutate(c.id); }} className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 p-1.5 rounded text-text-muted hover:text-error transition-opacity ml-1 shrink-0" aria-label="Delete conversation">
                <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4h6v2"/></svg>
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
