import type { Chunk, ChunkingOptions } from './types.js';
import { chunkParagraph } from './paragraph.chunker.js';

/** Regex to match markdown headers (# through ######). */
const HEADER_REGEX = /^(#{1,6})\s+(.+)$/;

interface MarkdownSection {
  header: string;
  headerLevel: number;
  body: string;
  startLine: number;
}

/**
 * Markdown chunking strategy.
 *
 * Splits on markdown headers (# through ######). Each section keeps its header.
 * Oversized sections are sub-chunked via the paragraph strategy, with the header
 * prepended to every sub-chunk so context is never lost.
 * Falls back to paragraph chunking if no headers are found.
 */
export function chunkMarkdown(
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

  // Parse into sections by header
  const sections = parseMarkdownSections(text);

  // If no headers found, fall back to paragraph chunking
  if (sections.length === 0) {
    return chunkParagraph(text, options);
  }

  const chunks: Chunk[] = [];

  for (const section of sections) {
    const sectionText = section.header
      ? `${section.header}\n\n${section.body}`.trim()
      : section.body.trim();

    if (!sectionText) continue;

    if (sectionText.length <= maxChunkSize) {
      const sectionLines = sectionText.split('\n');
      chunks.push({
        text: sectionText,
        startLine: section.startLine,
        endLine: section.startLine + sectionLines.length - 1,
        metadata: { header: section.header },
      });
    } else {
      // Oversized section: sub-chunk the body, prepend header to each
      const subChunks = chunkParagraph(section.body, {
        maxChunkSize: maxChunkSize - (section.header.length + 2),
        overlap,
      });

      for (const sub of subChunks) {
        const chunkText = section.header
          ? `${section.header}\n\n${sub.text}`
          : sub.text;

        chunks.push({
          text: chunkText,
          startLine: section.startLine + sub.startLine + (section.header ? 2 : 0),
          endLine: section.startLine + sub.endLine + (section.header ? 2 : 0),
          metadata: { header: section.header },
        });
      }
    }
  }

  return chunks;
}

/**
 * Parse markdown text into sections split by headers.
 */
function parseMarkdownSections(text: string): MarkdownSection[] {
  const lines = text.split('\n');
  const sections: MarkdownSection[] = [];

  let currentHeader = '';
  let currentLevel = 0;
  let currentBody: string[] = [];
  let sectionStartLine = 0;

  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(HEADER_REGEX);

    if (match) {
      // Flush previous section
      if (currentHeader || currentBody.length > 0) {
        sections.push({
          header: currentHeader,
          headerLevel: currentLevel,
          body: currentBody.join('\n').trim(),
          startLine: sectionStartLine,
        });
      }

      currentHeader = lines[i];
      currentLevel = match[1].length;
      currentBody = [];
      sectionStartLine = i;
    } else {
      currentBody.push(lines[i]);
    }
  }

  // Flush last section
  if (currentHeader || currentBody.length > 0) {
    sections.push({
      header: currentHeader,
      headerLevel: currentLevel,
      body: currentBody.join('\n').trim(),
      startLine: sectionStartLine,
    });
  }

  return sections;
}
