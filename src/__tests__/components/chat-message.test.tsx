import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ChatMessage } from '@/components/chat-message';
import type { ConversationMessage } from '@/lib/types';

function makeMessage(overrides: Partial<ConversationMessage> = {}): ConversationMessage {
  return { id: '1', conversationId: 'conv-1', role: 'user', content: 'Hello', sources: null, metadata: null, createdAt: '', ...overrides };
}

describe('ChatMessage', () => {
  it('renders user message', () => {
    render(<ChatMessage message={makeMessage({ content: 'Hello', role: 'user' })} />);
    expect(screen.getByText('Hello')).toBeInTheDocument();
  });

  it('renders assistant message', () => {
    render(<ChatMessage message={makeMessage({ content: 'I can help', role: 'assistant' })} />);
    expect(screen.getByText('I can help')).toBeInTheDocument();
  });

  it('shows sources when present', () => {
    render(<ChatMessage message={makeMessage({ role: 'assistant', sources: [{ documentId: 'd1', name: 'src/foo.ts', score: 0.9 }] })} />);
    expect(screen.getByText(/src\/foo\.ts/)).toBeInTheDocument();
  });

  it('does not show sources section when null', () => {
    render(<ChatMessage message={makeMessage({ sources: null })} />);
    expect(screen.queryByText(/Sources/)).not.toBeInTheDocument();
  });
});
