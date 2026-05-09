import type { ContextBlock, ConversationMessage, ModelCategory } from './types.js';
import { estimateTokens, getSectionBudgets } from './token-budget.js';

/**
 * Truncate text to fit within a token budget, adding a pruning marker.
 *
 * Truncation strategy per section:
 * - Top: truncate from the end (keep beginning -- user question)
 * - Middle: truncate from the start (keep most relevant chunks at end)
 * - Bottom: truncate from the start (keep final instructions)
 *
 * @param text - Text to truncate
 * @param tokenBudget - Maximum token count
 * @param sectionName - Section name for the pruning marker
 * @returns Truncated text with pruning marker if truncation occurred
 */
export function truncateWithMarker(
  text: string,
  tokenBudget: number,
  sectionName: string,
): string {
  const currentTokens = estimateTokens(text);
  if (currentTokens <= tokenBudget) return text;

  // Approximate character budget from token budget (~4 chars per token)
  const charBudget = tokenBudget * 4;
  const prunedTokens = currentTokens - tokenBudget;
  const marker = `\n[... ${prunedTokens} tokens pruned for Attention Preservation (${sectionName}) ...]\n`;

  // Reserve space for the marker itself
  const markerChars = marker.length;
  const availableChars = Math.max(0, charBudget - markerChars);

  if (sectionName === 'Top') {
    // Keep the beginning (user question), truncate from end
    return text.slice(0, availableChars) + marker;
  } else {
    // Middle and Bottom: keep the end (most important), truncate from start
    return marker + text.slice(text.length - availableChars);
  }
}

/**
 * Format conversation history as a readable string for the prompt.
 *
 * @param messages - Recent conversation messages
 * @param maxTurns - Maximum number of messages to include (default 10)
 * @returns Formatted conversation history
 */
export function formatConversationHistory(
  messages: ConversationMessage[],
  maxTurns = 10,
): string {
  if (messages.length === 0) return '';

  const recent = messages.slice(-maxTurns);
  const lines = recent.map((msg) => {
    const role = msg.role === 'user' ? 'User' : 'Assistant';
    return `${role}: ${msg.content}`;
  });

  return lines.join('\n\n');
}

export interface AssemblePromptInput {
  /** Current user message */
  userMessage: string;
  /** Recent conversation messages (oldest first) */
  conversationHistory: ConversationMessage[];
  /** Context blocks selected by knapsack algorithm */
  selectedBlocks: ContextBlock[];
  /** Model category for token budget calculation */
  modelCategory: ModelCategory;
  /** Optional custom system/collection instructions */
  systemInstructions?: string;
}

export interface AssemblePromptResult {
  /** The complete assembled prompt string */
  prompt: string;
  /**
   * The subset of selectedBlocks that were actually rendered into the MIDDLE
   * section of the prompt. May be smaller than selectedBlocks when per-block
   * formatting overhead (headers, separators) pushes the total over the
   * section budget. Routes should use this — not selectedBlocks — when
   * recording which sources the LLM actually saw.
   */
  renderedBlocks: ContextBlock[];
}

/**
 * Assemble a U-shaped prompt from user input, context, and instructions.
 *
 * U-Shaped attention pattern:
 * - TOP (40%): User question + conversation history (high attention zone)
 * - MIDDLE (20%): Retrieved context blocks (lower attention zone)
 * - BOTTOM (40%): Instructions and reminders (high attention zone)
 *
 * LLMs pay the most attention to the beginning and end of their context
 * window ("lost in the middle" effect). This layout ensures the user's
 * question and critical instructions are in the attention sweet spots.
 *
 * The MIDDLE section is built block-by-block rather than render-then-truncate
 * so that (a) no block is partially cut from its opening lines and (b) the
 * returned renderedBlocks accurately reflects what the LLM will see.
 *
 * @param input - Components to assemble
 * @returns Assembled prompt and the blocks that were actually rendered
 */
export function assemblePrompt(input: AssemblePromptInput): AssemblePromptResult {
  const {
    userMessage,
    conversationHistory,
    selectedBlocks,
    modelCategory,
    systemInstructions,
  } = input;

  const budgets = getSectionBudgets(modelCategory);

  // ── TOP SECTION (40%) ─────────────────────────────────────────────
  // User question, conversation history, collection instructions
  const topParts: string[] = [];

  topParts.push(`## Current Question\n\n${userMessage}`);

  const historyText = formatConversationHistory(conversationHistory);
  if (historyText) {
    topParts.push(`## Conversation History\n\n${historyText}`);
  }

  if (systemInstructions) {
    topParts.push(`## Instructions\n\n${systemInstructions}`);
  }

  const topRaw = topParts.join('\n\n');
  const topSection = truncateWithMarker(topRaw, budgets.top, 'Top');

  // ── MIDDLE SECTION (20%) ──────────────────────────────────────────
  // Retrieved context blocks, built block-by-block to stay within budget.
  //
  // The knapsack already fits block content within budgets.middle, but
  // per-block formatting (source header + separator) adds ~15-20 tokens of
  // overhead per block that the knapsack does not count. Building block-by-
  // block ensures we never partially cut a block's opening lines, and lets
  // us return the exact set of blocks the LLM will see.
  const renderedBlocks: ContextBlock[] = [];
  let middleSection: string;

  if (selectedBlocks.length === 0) {
    middleSection = '## Retrieved Context\n\nNo context documents were retrieved for this query.';
  } else {
    const SECTION_HEADER = '## Retrieved Context\n\n';
    const SEPARATOR = '\n\n---\n\n';
    let middleContent = SECTION_HEADER;
    let usedTokens = estimateTokens(SECTION_HEADER);

    for (let i = 0; i < selectedBlocks.length; i++) {
      const block = selectedBlocks[i];
      // Sanitize documentName: brackets, pipes, and newlines are structural
      // characters in the source header format and must not appear verbatim.
      const safeName = block.documentName?.replace(/[\][\r\n|]/g, '_');
      const header = safeName
        ? `[Source: ${safeName} | Relevance: ${(block.score * 100).toFixed(0)}%]`
        : `[Source ${i + 1} | Relevance: ${(block.score * 100).toFixed(0)}%]`;
      const blockText = `${header}\n${block.content}`;
      const piece = (i === 0 ? '' : SEPARATOR) + blockText;
      const pieceTokens = estimateTokens(piece);

      if (usedTokens + pieceTokens > budgets.middle && renderedBlocks.length > 0) {
        // Budget exhausted — stop. Always render at least one block so the
        // LLM has some context even if the budget is very tight.
        break;
      }

      middleContent += piece;
      usedTokens += pieceTokens;
      renderedBlocks.push(block);
    }

    middleSection = middleContent;
  }

  // ── BOTTOM SECTION (40%) ──────────────────────────────────────────
  // Output format instructions, grounding directive, final reminder
  const bottomParts: string[] = [];

  bottomParts.push(
    '## Response Guidelines',
    '',
    '- Answer based only on the provided context. If the context does not contain enough information, say so clearly.',
    '- If unsure, say so rather than guessing.',
    '- When referencing specific code or documents, mention the source file name.',
    '- Provide concise, actionable answers. Use code blocks for code snippets.',
  );

  if (renderedBlocks.length > 0) {
    bottomParts.push(
      '',
      `## Context Summary`,
      '',
      `You have been provided ${renderedBlocks.length} context document(s) from the knowledge base. Use them to inform your answer.`,
    );
  }

  bottomParts.push(
    '',
    '## Final Reminder',
    '',
    'Answer the user\'s question accurately using the provided context. Be direct and helpful.',
  );

  const bottomRaw = bottomParts.join('\n');
  const bottomSection = truncateWithMarker(bottomRaw, budgets.bottom, 'Bottom');

  // ── ASSEMBLE ──────────────────────────────────────────────────────
  return {
    prompt: [topSection, middleSection, bottomSection].join('\n\n---\n\n'),
    renderedBlocks,
  };
}
