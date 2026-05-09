import { extname } from 'node:path';

const MIME_MAP: Record<string, string> = {
  // Code
  '.ts': 'text/x-typescript',
  '.tsx': 'text/x-typescript',
  '.mts': 'text/x-typescript',
  '.cts': 'text/x-typescript',
  '.js': 'text/javascript',
  '.jsx': 'text/javascript',
  '.mjs': 'text/javascript',
  '.cjs': 'text/javascript',
  '.py': 'text/x-python',
  '.pyi': 'text/x-python',
  '.pyw': 'text/x-python',
  '.go': 'text/x-go',
  '.rs': 'text/x-rust',
  '.java': 'text/x-java',
  '.c': 'text/x-c',
  '.h': 'text/x-c',
  '.cpp': 'text/x-c++',
  '.cc': 'text/x-c++',
  '.cxx': 'text/x-c++',
  '.hpp': 'text/x-c++',
  '.hh': 'text/x-c++',
  '.hxx': 'text/x-c++',
  '.cs': 'text/x-csharp',
  '.rb': 'text/x-ruby',
  '.rake': 'text/x-ruby',
  '.php': 'text/x-php',
  // Markup / Docs
  '.md': 'text/markdown',
  '.mdx': 'text/markdown',
  '.markdown': 'text/markdown',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.xml': 'application/xml',
  '.svg': 'image/svg+xml',
  // Data
  '.json': 'application/json',
  '.jsonc': 'application/json',
  '.yaml': 'text/yaml',
  '.yml': 'text/yaml',
  '.toml': 'text/x-toml',
  '.csv': 'text/csv',
  // Config / Plain
  '.txt': 'text/plain',
  '.log': 'text/plain',
  '.env': 'text/plain',
  '.cfg': 'text/plain',
  '.ini': 'text/plain',
  '.conf': 'text/plain',
  '.sh': 'text/x-shellscript',
  '.bash': 'text/x-shellscript',
  '.zsh': 'text/x-shellscript',
  '.fish': 'text/x-shellscript',
  '.dockerfile': 'text/x-dockerfile',
  '.sql': 'text/x-sql',
  '.graphql': 'text/x-graphql',
  '.css': 'text/css',
  '.scss': 'text/x-scss',
  '.less': 'text/x-less',
};

const CODE_EXTENSIONS = new Set([
  '.ts', '.tsx', '.mts', '.cts',
  '.js', '.jsx', '.mjs', '.cjs',
  '.py', '.pyi', '.pyw',
  '.go', '.rs', '.java',
  '.c', '.h', '.cpp', '.cc', '.cxx', '.hpp', '.hh', '.hxx', '.cs',
  '.rb', '.rake', '.php',
  '.sh', '.bash', '.zsh',
  '.sql',
]);

const MARKDOWN_EXTENSIONS = new Set(['.md', '.mdx', '.markdown']);

export function detectMimeType(filepath: string): string {
  const ext = extname(filepath).toLowerCase();
  return MIME_MAP[ext] ?? 'text/plain';
}

export function detectDocumentType(
  filepath: string,
): 'code' | 'markdown' | 'text' | 'other' {
  const ext = extname(filepath).toLowerCase();
  if (CODE_EXTENSIONS.has(ext)) return 'code';
  if (MARKDOWN_EXTENSIONS.has(ext)) return 'markdown';
  if (ext === '.txt' || ext === '.log' || ext === '.json' || ext === '.yaml' || ext === '.yml' || ext === '.toml' || ext === '.csv') return 'text';
  return 'other';
}
