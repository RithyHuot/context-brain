'use client';
import { use, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMessages } from '@/hooks/use-messages';
import { useChatStream } from '@/hooks/use-chat-stream';
import { useConversation } from '@/hooks/use-conversations';
import { ChatMessageList } from '@/components/chat-message-list';
import { ChatInput } from '@/components/chat-input';
import { ContextSidebar } from '@/components/context-sidebar';
import { ChatSettings } from '@/components/chat-settings';
import { useRetrievalSettings } from '@/hooks/use-retrieval-settings';
import { ConversationList } from '@/components/conversation-list';
import { ErrorBanner } from '@/components/error-banner';
import { Pagination } from '@/components/pagination';

interface Props { params: Promise<{ conversationId: string }>; }

const MESSAGES_PAGE_SIZE = 50;

export default function ConversationPage({ params }: Props) {
  const { conversationId } = use(params);
  const router = useRouter();
  const [messagesOffset, setMessagesOffset] = useState(0);
  const { data: conversation, isLoading: convLoading, isError: convError } = useConversation(conversationId);
  const { data, refetch, isLoading: isMessagesLoading, isError: isMessagesError } = useMessages(
    conversationId,
    { limit: MESSAGES_PAGE_SIZE, offset: messagesOffset },
  );
  const { state, segments, sources, error, sendMessage, reset } = useChatStream(conversationId);
  const [settings, patchSettings, resetSettings] = useRetrievalSettings();
  const [pendingUserMessage, setPendingUserMessage] = useState<string | null>(null);

  if (convLoading) {
    return (
      <div className="flex flex-1 items-center justify-center text-sm text-text-muted">
        Loading conversation...
      </div>
    );
  }

  if (convError || !conversation) {
    return (
      <div className="flex flex-1 items-center justify-center text-sm text-error">
        Conversation not found.
      </div>
    );
  }

  const messages = data?.data ?? [];
  const totalMessages = data?.total ?? 0;
  const isStreaming = state === 'streaming';

  const handleSend = async (content: string) => {
    setPendingUserMessage(content);
    try {
      await sendMessage(content, {
        topK: settings.topK,
        hydeEnabled: settings.hydeEnabled,
        mmrEnabled: settings.mmrEnabled,
        queryExpansionEnabled: settings.queryExpansionEnabled,
        bypassCache: settings.bypassCache,
      });
      await refetch();
    } finally {
      setPendingUserMessage(null);
      reset();
    }
  };

  return (
    <div className="flex flex-1 overflow-hidden">
      {conversation?.collectionId && (
        <div className="w-52 shrink-0 border-r border-border bg-surface-secondary overflow-hidden flex flex-col">
          <ConversationList
            collectionId={conversation.collectionId}
            selectedId={conversationId}
            onSelect={(id) => router.push(`/chat/${id}`)}
          />
        </div>
      )}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <div className="flex items-center justify-between px-4 py-2 border-b border-border bg-surface-secondary shrink-0">
          <span className="text-xs font-medium text-text-muted truncate">{conversation.title ?? 'Untitled Chat'}</span>
          <ChatSettings
            settings={settings}
            onPatch={patchSettings}
            onReset={resetSettings}
            surface="chat"
          />
        </div>
        {error && (
          <div className="px-4 py-2 bg-error/10 text-error text-sm border-b border-error/20 shrink-0">Error: {error}</div>
        )}
        {isMessagesLoading ? (
          <div className="flex-1 p-4 space-y-3 overflow-hidden">
            {[1, 2, 3].map(i => <div key={i} className="h-12 animate-pulse rounded-lg bg-surface-tertiary" />)}
          </div>
        ) : isMessagesError ? (
          <ErrorBanner title="Failed to load messages" message="Could not load conversation history. Try refreshing the page." variant="error" />
        ) : (
          <>
            {totalMessages > MESSAGES_PAGE_SIZE && (
              <div className="px-4 pt-3">
                <Pagination
                  total={totalMessages}
                  limit={MESSAGES_PAGE_SIZE}
                  offset={messagesOffset}
                  onPageChange={setMessagesOffset}
                />
              </div>
            )}
            <ChatMessageList
              messages={messages}
              streamingSegments={segments}
              isStreaming={isStreaming}
              pendingUserMessage={pendingUserMessage}
            />
          </>
        )}
        <ChatInput onSend={handleSend} disabled={isStreaming} placeholder="Ask a question about your codebase..." />
      </div>
      <ContextSidebar sources={sources} />
    </div>
  );
}
