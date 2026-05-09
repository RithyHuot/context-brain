import { extname } from 'node:path';

const EXTENSION_MAP: Record<string, string> = {
  // TypeScript
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  // JavaScript
  '.js': 'javascript',
  '.jsx': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  // Python
  '.py': 'python',
  '.pyi': 'python',
  '.pyw': 'python',
  // Go
  '.go': 'go',
  // Rust
  '.rs': 'rust',
  // Java
  '.java': 'java',
  // C
  '.c': 'c',
  '.h': 'c',
  // C++
  '.cpp': 'cpp',
  '.cc': 'cpp',
  '.cxx': 'cpp',
  '.hpp': 'cpp',
  '.hh': 'cpp',
  '.hxx': 'cpp',
  // C#
  '.cs': 'c_sharp',
  // Ruby
  '.rb': 'ruby',
  '.rake': 'ruby',
  // PHP
  '.php': 'php',
  // Markdown
  '.md': 'markdown',
  '.mdx': 'markdown',
  '.markdown': 'markdown',
};

/** Grammar names that tree-sitter supports for code chunking. Maps internal language names to WASM filenames. */
const GRAMMAR_NAMES: Record<string, string> = {
  typescript: 'typescript',
  javascript: 'javascript',
  python: 'python',
  go: 'go',
  rust: 'rust',
  java: 'java',
  c: 'c',
  cpp: 'cpp',
  c_sharp: 'c_sharp',
  ruby: 'ruby',
  php: 'php',
};

/**
 * Detect language from file path extension.
 * Returns null for unknown/binary file types.
 */
export function detectLanguage(filepath: string): string | null {
  const ext = extname(filepath).toLowerCase();
  return EXTENSION_MAP[ext] ?? null;
}

/**
 * Returns the tree-sitter grammar name for a language, or null if
 * the language doesn't have a tree-sitter grammar (e.g. markdown).
 */
export function getGrammarName(language: string): string | null {
  return GRAMMAR_NAMES[language] ?? null;
}

/**
 * Returns true if the file should be chunked with the code strategy.
 */
export function isCodeFile(filepath: string): boolean {
  const lang = detectLanguage(filepath);
  return lang !== null && lang !== 'markdown';
}

/**
 * Returns true if the file should be chunked with the markdown strategy.
 */
export function isMarkdownFile(filepath: string): boolean {
  return detectLanguage(filepath) === 'markdown';
}

/** Extensions for plain text / prose files that get paragraph chunking. */
const PROSE_EXTENSIONS = new Set(['.txt', '.log']);

/**
 * Returns true if the file is plain text / prose (should use paragraph chunking).
 */
export function isProseFile(filepath: string): boolean {
  const ext = extname(filepath).toLowerCase();
  return PROSE_EXTENSIONS.has(ext);
}
