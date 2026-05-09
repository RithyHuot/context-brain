'use client';
import { useEffect, useRef } from 'react';
import type { ConversationMessage, StreamSegment } from '@/lib/types';
import { ChatMessage } from './chat-message';
import { MarkdownContent } from './markdown-content';
import { ToolCallChip } from './tool-call-chip';

interface ChatMessageListProps {
  messages: ConversationMessage[];
  /** Interleaved text + tool-call view of the streaming assistant turn. */
  streamingSegments?: StreamSegment[];
  isStreaming?: boolean;
  /**
   * User's just-submitted message, shown optimistically while the stream is in
   * flight. The persisted copy only appears in `messages` after `chat:done` →
   * refetch, so without this the chat area would be blank during retrieval +
   * LLM latency.
   */
  pendingUserMessage?: string | null;
}

export function ChatMessageList({ messages, streamingSegments, isStreaming, pendingUserMessage }: ChatMessageListProps) {
  const bottomRef = useRef<HTMLDivElement>(null);
  const segmentSignature = (streamingSegments ?? []).length;
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, segmentSignature, pendingUserMessage]);

  const hasStreamingContent = !!streamingSegments && streamingSegments.length > 0;
  // Optimistic bubbles stay visible until the caller clears them (after
  // refetch brings in the persisted messages). Gating on `isStreaming` hid
  // them the instant `chat:done` flipped state, which created a blank gap
  // until refetch resolved — users saw that as "response vanished".
  const showPendingUser = !!pendingUserMessage;
  const showAssistantBubble = isStreaming || hasStreamingContent;

  return (
    <div className="flex-1 overflow-y-auto px-5 py-5">
      {messages.length === 0 && !isStreaming && !showPendingUser && !showAssistantBubble && (
        <div className="flex flex-col items-center justify-center h-full gap-3">
          <svg className="h-8 w-8 text-text-muted" fill="none" viewBox="0 0 24 24" strokeWidth="1" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" d="M7.5 8.25h9m-9 3H12m-9.75 1.51c0 1.6 1.123 2.994 2.707 3.227 1.129.166 2.27.293 3.423.379.35.026.67.21.865.501L12 21l2.755-4.133a1.14 1.14 0 0 1 .865-.501 48.172 48.172 0 0 0 3.423-.379c1.584-.233 2.707-1.626 2.707-3.228V6.741c0-1.602-1.123-2.995-2.707-3.228A48.394 48.394 0 0 0 12 3c-2.392 0-4.744.175-7.043.513C3.373 3.746 2.25 5.14 2.25 6.741v6.018Z" />
          </svg>
          <p className="text-text-muted text-sm">Ask a question to get started</p>
        </div>
      )}
      {messages.map((m) => <ChatMessage key={m.id} message={m} />)}
      {showPendingUser && (
        <div className="flex justify-end mb-5">
          <div className="max-w-[78%] rounded-2xl rounded-br-sm px-4 py-3 bg-brain-600 text-white">
            <p className="text-sm whitespace-pre-wrap leading-relaxed">{pendingUserMessage}</p>
          </div>
        </div>
      )}
      {showAssistantBubble && (
        <div className="flex justify-start mb-5">
          <div className="max-w-[78%] rounded-2xl rounded-bl-sm px-4 py-3 bg-surface-secondary text-text-primary border border-border">
            {hasStreamingContent ? (
              <>
                <div className="text-sm">
                  {streamingSegments!.map((seg, i) =>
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
                </div>
                {isStreaming && (
                  <span className="inline-block w-1.5 h-4 bg-brain-400 animate-pulse ml-1 align-middle rounded-sm" />
                )}
              </>
            ) : (
              <div className="flex items-center gap-1.5 text-sm text-text-muted" aria-label="Thinking">
                <span className="inline-block w-1.5 h-1.5 rounded-full bg-text-muted animate-bounce" style={{ animationDelay: '0ms' }} />
                <span className="inline-block w-1.5 h-1.5 rounded-full bg-text-muted animate-bounce" style={{ animationDelay: '120ms' }} />
                <span className="inline-block w-1.5 h-1.5 rounded-full bg-text-muted animate-bounce" style={{ animationDelay: '240ms' }} />
              </div>
            )}
          </div>
        </div>
      )}
      <div ref={bottomRef} />
    </div>
  );
}
