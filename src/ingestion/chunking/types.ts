export interface Chunk {
  /** The text content of this chunk. */
  text: string;
  /** Zero-indexed start line in the original document. */
  startLine: number;
  /** Zero-indexed end line in the original document (inclusive). */
  endLine: number;
  /** Language hint (e.g. 'typescript', 'python'). */
  language?: string;
  /** Metadata: AST node type, header context, etc. */
  metadata?: Record<string, unknown>;
}

export interface ChunkingOptions {
  /** Maximum chunk size in characters. */
  maxChunkSize: number;
  /** Overlap in characters between consecutive chunks. */
  overlap: number;
}

export interface CodeChunkingOptions extends ChunkingOptions {
  /** Maximum characters per code chunk before splitting oversized nodes. */
  codeMaxChars?: number;
}

export type ChunkingStrategy = 'code' | 'markdown' | 'recursive' | 'paragraph';
