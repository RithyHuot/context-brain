import type { ConversationMessage } from '../chat/types.js';
import type { OllamaClient } from '../embedding/ollama-client.js';
import { formatConversationHistory } from '../chat/context-assembly.js';
import { logger } from '../lib/logger.js';

/**
 * Rewrite a context-dependent follow-up query into a standalone search query
 * using recent conversation history.
 *
 * Returns the original message unchanged when:
 * - recentHistory is empty (first turn — no context to resolve)
 * - the Ollama call fails for any reason (graceful degradation)
 *
 * Security note: userMessage and history content are embedded directly in the
 * prompt string without structural escaping. The worst-case outcome is a
 * mangled retrieval query (gracefully degraded), not data exfiltration, because
 * this step only affects which chunks are retrieved — it does not control any
 * command execution or database writes.
 *
 * @param userMessage  The current user message
 * @param recentHistory  Recent conversation messages (≤6), oldest first — caller is responsible for slicing
 * @param ollamaClient  Client pre-configured with a short timeout (e.g. 5 000 ms)
 * @param model  Ollama model name (e.g. 'phi4-mini')
 */
/** Search queries should be concise. Cap prevents oversized phi4-mini output from reaching the retrieval pipeline. */
const MAX_REWRITE_LENGTH = 500;

export async function rewriteQuery(
  userMessage: string,
  recentHistory: ConversationMessage[],
  ollamaClient: OllamaClient,
  model: string,
): Promise<string> {
  if (recentHistory.length === 0) {
    return userMessage;
  }

  // Caller already slices to ≤6 messages; use default maxTurns to avoid double-limiting.
  const historyText = formatConversationHistory(recentHistory);
  const prompt = [
    'Conversation history:',
    historyText,
    '',
    `Follow-up question: ${userMessage}`,
    '',
    'Rewrite the follow-up as a standalone search query for a code search tool.',
    'Output only the rewritten query, nothing else.',
  ].join('\n');

  try {
    const response = await ollamaClient.generate({ model, prompt });
    const rewritten = response.response.trim();
    if (!rewritten) {
      logger.warn({ model }, 'Query rewriter returned empty response; using original query');
      return userMessage;
    }
    if (rewritten.length > MAX_REWRITE_LENGTH) {
      logger.warn({ model, length: rewritten.length }, 'Query rewriter returned oversized response; using original query');
      return userMessage;
    }
    return rewritten;
  } catch (err) {
    logger.warn({ err, model }, 'Query rewrite failed; using original query');
    return userMessage;
  }
}
