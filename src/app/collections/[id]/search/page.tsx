'use client';
import { useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useCollection } from '@/hooks/use-collections';
import { useSearch } from '@/hooks/use-search';
import { useConversations, useCreateConversation, useDeleteConversation } from '@/hooks/use-conversations';
import { useAnswerStream } from '@/hooks/use-answer-stream';
import { ChatSettings } from '@/components/chat-settings';
import { useRetrievalSettings } from '@/hooks/use-retrieval-settings';
import { SearchBar } from '@/components/search-bar';
import { SearchResults } from '@/components/search-results';
import { ErrorBanner } from '@/components/error-banner';
import { MarkdownContent } from '@/components/markdown-content';
import { ToolCallChip } from '@/components/tool-call-chip';
import { formatRelativeTime, rerankerTierLabel } from '@/lib/utils';

type Mode = 'search' | 'answer' | 'chat';

const MODE_DESCRIPTIONS: Record<Mode, string> = {
  search: 'Ranked code matches — retrieval only, no AI answer.',
  answer: 'One-off Q&A — AI reads retrieved chunks. No conversation history.',
  chat: 'Multi-turn chat — follow-ups use prior turns for context.',
};

export default function ExplorePage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [mode, setMode] = useState<Mode>('search');
  const { data: collection } = useCollection(id);
  const search = useSearch(id);
  const answerStream = useAnswerStream(id);
  const [settings, patchSettings, resetSettings] = useRetrievalSettings();
  const { data: conversationsData, isLoading: convLoading } = useConversations(id);
  const createConversation = useCreateConversation();
  const deleteConversation = useDeleteConversation();

  const conversations = conversationsData?.data ?? [];

  const handleNewChat = async () => {
    try {
      const conv = await createConversation.mutateAsync({ collectionId: id });
      router.push(`/chat/${conv.id}`);
    } catch {
      // createConversation.isError becomes true and is shown via the error banner below
    }
  };

  return (
    <div className="flex-1 overflow-auto p-6">
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-text-primary">{collection?.name ?? '...'}</h1>
          <p className="mt-1 text-sm text-text-secondary">{MODE_DESCRIPTIONS[mode]}</p>
        </div>
        {/* Mode toggle */}
        <div className="flex rounded-lg border border-border overflow-hidden">
          <button
            onClick={() => setMode('search')}
            className={`px-4 py-2 text-sm font-medium transition-colors ${mode === 'search' ? 'bg-brain-600 text-white' : 'text-text-secondary hover:bg-surface-secondary'}`}
          >
            Search
          </button>
          <button
            onClick={() => { setMode('answer'); answerStream.reset(); }}
            className={`px-4 py-2 text-sm font-medium transition-colors ${mode === 'answer' ? 'bg-brain-600 text-white' : 'text-text-secondary hover:bg-surface-secondary'}`}
          >
            Ask AI
          </button>
          <button
            onClick={() => setMode('chat')}
            className={`px-4 py-2 text-sm font-medium transition-colors ${mode === 'chat' ? 'bg-brain-600 text-white' : 'text-text-secondary hover:bg-surface-secondary'}`}
          >
            Chat
          </button>
        </div>
      </div>

      {mode === 'search' && (
        <div className="space-y-4">
          <SearchBar
            onSearch={(query) => search.mutate({ query })}
            isSearching={search.isPending}
            placeholder={`Search in ${collection?.name ?? 'collection'}...`}
          />
          {search.isError && (
            <ErrorBanner
              title="Search failed"
              message={search.error instanceof Error ? search.error.message : 'Unknown error'}
              variant="error"
            />
          )}
          {search.isPending ? (
            <div className="space-y-3" aria-busy="true" aria-live="polite">
              <div className="h-4 w-56 animate-pulse rounded bg-surface-tertiary" />
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-28 animate-pulse rounded-lg bg-surface-tertiary" />
              ))}
            </div>
          ) : (
            search.data && <SearchResults response={search.data} />
          )}
        </div>
      )}

      {mode === 'answer' && (
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <div className="flex-1">
              <SearchBar
                onSearch={(query) => {
                  void answerStream.ask(query, {
                    topK: settings.topK,
                    hydeEnabled: settings.hydeEnabled,
                    mmrEnabled: settings.mmrEnabled,
                    bypassCache: settings.bypassCache,
                  });
                }}
                isSearching={answerStream.state === 'streaming'}
                placeholder={`Ask a question about ${collection?.name ?? 'this collection'}...`}
              />
            </div>
            <ChatSettings
              settings={settings}
              onPatch={patchSettings}
              onReset={resetSettings}
              surface="answer"
            />
          </div>
          {answerStream.error && (
            <ErrorBanner
              title="Answer failed"
              message={answerStream.error}
              variant="error"
            />
          )}
          {(() => {
            // Dedupe by documentId — multiple chunks from the same file share
            // one documentId, which would otherwise cause duplicate React keys.
            const seen = new Set<string>();
            const uniqueUsedSources = answerStream.sources.filter((s) => {
              if (!s.used || seen.has(s.documentId)) return false;
              seen.add(s.documentId);
              return true;
            });
            if (uniqueUsedSources.length === 0) return null;
            return (
              <div className="flex flex-wrap gap-2">
                {uniqueUsedSources.map((s) => (
                  <span
                    key={s.documentId}
                    className="inline-flex items-center rounded-full bg-brain-500/10 px-3 py-1 text-xs font-medium text-brain-300 border border-brain-500/20"
                    title={`Score: ${s.score.toFixed(3)}`}
                  >
                    {s.name}
                  </span>
                ))}
              </div>
            );
          })()}
          {(answerStream.segments.length > 0 || answerStream.state === 'streaming') && (
            <div className="rounded-xl border border-border bg-surface p-5">
              <div className="text-sm text-text-primary">
                {answerStream.segments.map((seg, i) =>
                  seg.kind === 'text' ? (
                    <MarkdownContent key={`t-${i}`} content={seg.content} />
                  ) : (
                    <ToolCallChip
                      key={seg.id || `tc-${i}`}
                      name={seg.name}
                      input={seg.input}
                      status={seg.status}
                      result={seg.result}
                    />
                  ),
                )}
                {answerStream.state === 'streaming' && (
                  <span className="ml-0.5 inline-block h-4 w-0.5 animate-pulse bg-text-primary align-middle" aria-hidden="true" />
                )}
              </div>
              {answerStream.state === 'done' && answerStream.rerankerTier !== null && (
                <div className="mt-3 flex items-center gap-3 text-xs text-text-muted">
                  <span>Reranker: {rerankerTierLabel(answerStream.rerankerTier)}</span>
                  {answerStream.cacheHit !== null && <span>• Cache: {answerStream.cacheHit ? 'hit' : 'miss'}</span>}
                  {answerStream.latencyMs !== null && <span>• {answerStream.latencyMs} ms</span>}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {mode === 'chat' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-sm text-text-secondary">
              {conversations.length === 0 ? 'No conversations yet' : `${conversations.length} conversation${conversations.length === 1 ? '' : 's'}`}
            </p>
            <button
              onClick={handleNewChat}
              disabled={createConversation.isPending}
              className="rounded-lg bg-brain-600 px-4 py-2 text-sm font-medium text-white hover:bg-brain-500 disabled:opacity-50 transition-colors"
            >
              {createConversation.isPending ? 'Creating...' : 'New Chat'}
            </button>
          </div>
          {createConversation.isError && (
            <ErrorBanner
              title="Failed to create conversation"
              message={createConversation.error instanceof Error ? createConversation.error.message : 'Unknown error'}
              variant="error"
            />
          )}
          {convLoading ? (
            <div className="space-y-3">
              {[1, 2, 3].map((i) => <div key={i} className="h-16 animate-pulse rounded-lg bg-surface-tertiary" />)}
            </div>
          ) : conversations.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border-strong p-12 text-center">
              <p className="text-text-secondary">No conversations yet</p>
              <p className="mt-1 text-sm text-text-muted">Start a new chat to ask questions about this collection</p>
            </div>
          ) : (
            <div className="space-y-2">
              {conversations.map((c) => (
                <div
                  key={c.id}
                  className="flex items-center gap-3 p-4 bg-surface rounded-xl border border-border hover:border-brain-300 transition-colors group cursor-pointer"
                  onClick={() => router.push(`/chat/${c.id}`)}
                >
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-text-primary truncate">{c.title ?? 'Untitled Chat'}</p>
                    <p className="text-xs text-text-muted mt-0.5">{formatRelativeTime(c.updatedAt)}</p>
                  </div>
                  <button
                    onClick={(e) => { e.stopPropagation(); deleteConversation.mutate(c.id); }}
                    className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 p-1.5 rounded text-text-muted hover:text-error transition-opacity shrink-0"
                    aria-label="Delete conversation"
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4h6v2"/></svg>
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
    </div>
  );
}
