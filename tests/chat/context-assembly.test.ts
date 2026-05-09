import { describe, it, expect } from 'vitest';
import {
  assemblePrompt,
  truncateWithMarker,
  formatConversationHistory,
} from '../../src/chat/context-assembly.js';
import type { ContextBlock, ConversationMessage } from '../../src/chat/types.js';

function makeBlock(content: string, score = 0.8): ContextBlock {
  return {
    source: 'vector-search',
    content,
    tokens: Math.ceil(content.length / 4),
    score,
    compressionRatio: 1.0,
  };
}

function makeMessage(
  role: 'user' | 'assistant',
  content: string,
): ConversationMessage {
  return {
    id: `msg-${Math.random().toString(36).slice(2)}`,
    conversationId: 'conv-1',
    role,
    content,
    sources: null,
    metadata: null,
    createdAt: new Date(),
  };
}

describe('context-assembly', () => {
  describe('truncateWithMarker', () => {
    it('returns text unchanged if within budget', () => {
      const text = 'short text';
      const result = truncateWithMarker(text, 1000, 'Top');
      expect(result).toBe(text);
    });

    it('truncates and adds pruning marker', () => {
      const text = 'a'.repeat(400); // 100 tokens
      const result = truncateWithMarker(text, 50, 'Top');
      expect(result.length).toBeLessThan(400);
      expect(result).toContain('[...');
      expect(result).toContain('tokens pruned for Attention Preservation (Top)');
    });
  });

  describe('formatConversationHistory', () => {
    it('formats user and assistant messages', () => {
      const messages = [
        makeMessage('user', 'What is auth?'),
        makeMessage('assistant', 'Auth is authentication.'),
      ];

      const result = formatConversationHistory(messages);
      expect(result).toContain('User: What is auth?');
      expect(result).toContain('Assistant: Auth is authentication.');
    });

    it('returns empty string for no messages', () => {
      expect(formatConversationHistory([])).toBe('');
    });

    it('limits to most recent N turns', () => {
      const messages = Array.from({ length: 20 }, (_, i) =>
        makeMessage(i % 2 === 0 ? 'user' : 'assistant', `Message ${i}`),
      );

      // Default limit should truncate older messages
      const result = formatConversationHistory(messages, 5);
      // Should only include last 5 messages
      expect(result).toContain('Message 15');
      expect(result).toContain('Message 19');
      expect(result).not.toContain('Message 0');
    });
  });

  describe('assemblePrompt', () => {
    it('assembles all three sections in correct order', () => {
      const { prompt } = assemblePrompt({
        userMessage: 'How does auth work?',
        conversationHistory: [],
        selectedBlocks: [
          makeBlock('JWT token verification in auth.ts'),
          makeBlock('Login handler in routes/login.ts'),
        ],
        modelCategory: 'balanced',
      });

      // TOP: user message
      const topIdx = prompt.indexOf('How does auth work?');
      // MIDDLE: context blocks
      const middleIdx = prompt.indexOf('JWT token verification');
      // BOTTOM: instructions
      const bottomIdx = prompt.indexOf('Answer based only on the provided context');

      expect(topIdx).toBeGreaterThanOrEqual(0);
      expect(middleIdx).toBeGreaterThan(topIdx);
      expect(bottomIdx).toBeGreaterThan(middleIdx);
    });

    it('includes conversation history in top section', () => {
      const history = [
        makeMessage('user', 'What is a JWT?'),
        makeMessage('assistant', 'A JWT is a JSON Web Token.'),
      ];

      const { prompt } = assemblePrompt({
        userMessage: 'How is it used in auth?',
        conversationHistory: history,
        selectedBlocks: [],
        modelCategory: 'balanced',
      });

      expect(prompt).toContain('What is a JWT?');
      expect(prompt).toContain('JSON Web Token');
      expect(prompt).toContain('How is it used in auth?');
    });

    it('separates context blocks with dividers', () => {
      const { prompt } = assemblePrompt({
        userMessage: 'test',
        conversationHistory: [],
        selectedBlocks: [
          makeBlock('Block one content'),
          makeBlock('Block two content'),
        ],
        modelCategory: 'balanced',
      });

      expect(prompt).toContain('Block one content');
      expect(prompt).toContain('---');
      expect(prompt).toContain('Block two content');
    });

    it('includes bottom section instructions', () => {
      const { prompt } = assemblePrompt({
        userMessage: 'test',
        conversationHistory: [],
        selectedBlocks: [],
        modelCategory: 'balanced',
      });

      expect(prompt).toContain('Answer based only on the provided context');
      expect(prompt).toContain('If unsure, say so');
    });

    it('handles empty context blocks (no middle section)', () => {
      const { prompt } = assemblePrompt({
        userMessage: 'Hello',
        conversationHistory: [],
        selectedBlocks: [],
        modelCategory: 'fast',
      });

      expect(prompt).toContain('Hello');
      expect(prompt).toContain('No context documents were retrieved');
    });

    it('respects model category budget differences', () => {
      // Two 6000-char blocks (~1500 tokens each with header).
      // fast  middle budget: floor(12000 * 0.2) = 2400 tokens → only block 1 fits
      // powerful middle budget: floor(50000 * 0.2) = 10000 tokens → both blocks fit
      // assemblePrompt always renders at least 1 block, so fast renders 1, powerful renders 2.
      const blocks = [makeBlock('x'.repeat(6000)), makeBlock('y'.repeat(6000))];

      const { prompt: smallPrompt } = assemblePrompt({
        userMessage: 'test',
        conversationHistory: [],
        selectedBlocks: blocks,
        modelCategory: 'fast',
      });

      const { prompt: largePrompt } = assemblePrompt({
        userMessage: 'test',
        conversationHistory: [],
        selectedBlocks: blocks,
        modelCategory: 'powerful',
      });

      expect(smallPrompt.length).toBeLessThan(largePrompt.length);
    });

    it('includes custom system instructions when provided', () => {
      const { prompt } = assemblePrompt({
        userMessage: 'test',
        conversationHistory: [],
        selectedBlocks: [],
        modelCategory: 'balanced',
        systemInstructions: 'Always respond in bullet points.',
      });

      expect(prompt).toContain('Always respond in bullet points.');
    });
  });
});
