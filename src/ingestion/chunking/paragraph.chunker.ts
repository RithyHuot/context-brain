import type { Chunk, ChunkingOptions } from './types.js';

/**
 * Paragraph chunking strategy.
 *
 * Splits text into fixed-size chunks with configurable overlap.
 * Tries to break at boundary points in priority order:
 *   1. Paragraph boundary (double newline)
 *   2. Sentence boundary (". ")
 *   3. Line boundary ("\n")
 *   4. Hard character cut (fallback)
 */
export function chunkParagraph(
  text: string,
  options: ChunkingOptions,
): Chunk[] {
  const { maxChunkSize, overlap } = options;

  if (!text || text.length === 0) return [];

  if (text.length <= maxChunkSize) {
    const lines = text.split('\n');
    return [
      {
        text,
        startLine: 0,
        endLine: Math.max(0, lines.length - 1),
      },
    ];
  }

  const chunks: Chunk[] = [];
  let position = 0;

  while (position < text.length) {
    let end = Math.min(position + maxChunkSize, text.length);

    if (end < text.length) {
      // Try to find a good break point within the window
      const window = text.slice(position, end);

      // Priority 1: paragraph boundary (double newline)
      const paragraphBreak = window.lastIndexOf('\n\n');
      if (paragraphBreak > maxChunkSize * 0.3) {
        end = position + paragraphBreak + 2;
      } else {
        // Priority 2: sentence boundary (". ")
        const sentenceBreak = window.lastIndexOf('. ');
        if (sentenceBreak > maxChunkSize * 0.3) {
          end = position + sentenceBreak + 1;
        } else {
          // Priority 3: line boundary
          const lineBreak = window.lastIndexOf('\n');
          if (lineBreak > maxChunkSize * 0.3) {
            end = position + lineBreak + 1;
          }
          // else: hard cut at maxChunkSize
        }
      }
    }

    const chunkText = text.slice(position, end).trim();

    if (chunkText.length > 0) {
      const textBefore = text.slice(0, position);
      const startLine = textBefore.split('\n').length - 1;
      const chunkLines = chunkText.split('\n');
      const endLine = startLine + chunkLines.length - 1;

      chunks.push({
        text: chunkText,
        startLine,
        endLine,
      });
    }

    // Move position forward, accounting for overlap
    const advance = end - position;
    position = end - Math.min(overlap, advance - 1);

    // Prevent infinite loop: always advance at least 1 character
    if (position <= end - advance) {
      position = end;
    }
  }

  return chunks;
}
