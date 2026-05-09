import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ChatMessageList } from '@/components/chat-message-list';
import type { ConversationMessage } from '@/lib/types';

function makeMessage(id: string, content: string, role: 'user' | 'assistant' = 'user'): ConversationMessage {
  return { id, conversationId: 'conv-1', role, content, sources: null, metadata: null, createdAt: '' };
}

describe('ChatMessageList', () => {
  it('renders all messages', () => {
    render(<ChatMessageList messages={[makeMessage('1', 'First'), makeMessage('2', 'Second', 'assistant')]} />);
    expect(screen.getByText('First')).toBeInTheDocument();
    expect(screen.getByText('Second')).toBeInTheDocument();
  });

  it('shows empty state when no messages', () => {
    render(<ChatMessageList messages={[]} />);
    expect(screen.getByText(/Ask a question/)).toBeInTheDocument();
  });

  it('shows streaming content via segments', () => {
    render(
      <ChatMessageList
        messages={[]}
        streamingSegments={[{ kind: 'text', content: 'Thinking...' }]}
        isStreaming
      />,
    );
    expect(screen.getByText('Thinking...')).toBeInTheDocument();
  });

  it('keeps the assistant bubble visible after chat:done while refetch runs', () => {
    // After chat:done the hook flips isStreaming off but keeps segments —
    // the bubble must stay rendered so the UI isn't blank between
    // stream-end and the messages refetch resolving.
    render(
      <ChatMessageList
        messages={[]}
        streamingSegments={[{ kind: 'text', content: 'Here is the answer.' }]}
        isStreaming={false}
        pendingUserMessage="what is X"
      />,
    );
    expect(screen.getByText('Here is the answer.')).toBeInTheDocument();
    expect(screen.getByText('what is X')).toBeInTheDocument();
  });

  it('interleaves text and tool-call chips in segment order', () => {
    render(
      <ChatMessageList
        messages={[]}
        streamingSegments={[
          { kind: 'text', content: 'Let me look.' },
          {
            kind: 'tool_call',
            id: 'toolu_1',
            name: 'mcp__context-brain__find_symbol',
            input: { symbolName: 'spawnCli' },
            status: 'pending',
          },
          { kind: 'text', content: 'Found it.' },
        ]}
        isStreaming
      />,
    );
    expect(screen.getByText('Let me look.')).toBeInTheDocument();
    expect(screen.getByText('Found it.')).toBeInTheDocument();
    // The chip strips the mcp__context-brain__ prefix for display.
    expect(screen.getByText('find_symbol')).toBeInTheDocument();
  });
});
