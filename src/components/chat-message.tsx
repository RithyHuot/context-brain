import type { ConversationMessage } from '@/lib/types';
import { MarkdownContent } from './markdown-content';

interface ChatMessageProps { message: ConversationMessage; }

export function ChatMessage({ message }: ChatMessageProps) {
  const isUser = message.role === 'user';
  return (
    <div className={`flex ${isUser ? 'justify-end' : 'justify-start'} mb-5`}>
      <div className={`max-w-[78%] rounded-2xl px-4 py-3 ${isUser ? 'bg-brain-600 text-white rounded-br-sm' : 'bg-surface-secondary text-text-primary border border-border rounded-bl-sm'}`}>
        {isUser ? (
          <p className="text-sm whitespace-pre-wrap leading-relaxed">{message.content}</p>
        ) : (
          <div className="text-sm">
            <MarkdownContent content={message.content} />
          </div>
        )}
        {message.sources && message.sources.length > 0 && (
          <div className="mt-2 pt-2 border-t border-white/10">
            <p className="text-xs opacity-60">Sources: {message.sources.map((s) => s.name).join(', ')}</p>
          </div>
        )}
      </div>
    </div>
  );
}
