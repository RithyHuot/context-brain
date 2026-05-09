import { readFileSync } from 'node:fs';
import { Query } from 'web-tree-sitter';
import { validatePath } from '../validation/path-validator.js';
import { suggestSiblings } from './path-hints.js';
import type { DefinitionResult } from '../types.js';
import type { GrammarLoader } from '../../ingestion/tree-sitter/loader.js';
import { AppError } from '../../lib/errors.js';
import { detectLanguage } from '../../ingestion/language-detect.js';

/**
 * Definition patterns for different languages.
 * Each pattern captures the symbol name in group 1.
 */
const DEFINITION_PATTERNS: Record<string, RegExp[]> = {
  typescript: [
    /(?:export\s+)?(?:async\s+)?function\s+(\w+)/,
    /(?:export\s+)?class\s+(\w+)/,
    /(?:export\s+)?interface\s+(\w+)/,
    /(?:export\s+)?type\s+(\w+)\s*=/,
    /(?:export\s+)?enum\s+(\w+)/,
    /(?:export\s+)?(?:const|let|var)\s+(\w+)/,
  ],
  javascript: [
    /(?:export\s+)?(?:async\s+)?function\s+(\w+)/,
    /(?:export\s+)?class\s+(\w+)/,
    /(?:export\s+)?(?:const|let|var)\s+(\w+)/,
  ],
  python: [
    /^(?:async\s+)?def\s+(\w+)/,
    /^class\s+(\w+)/,
    /^(\w+)\s*=/,
  ],
  go: [
    /^func\s+(?:\([^)]+\)\s+)?(\w+)/,
    /^type\s+(\w+)/,
    /^var\s+(\w+)/,
    /^const\s+(\w+)/,
  ],
  rust: [
    /(?:pub\s+)?(?:async\s+)?fn\s+(\w+)/,
    /(?:pub\s+)?struct\s+(\w+)/,
    /(?:pub\s+)?enum\s+(\w+)/,
    /(?:pub\s+)?trait\s+(\w+)/,
    /(?:pub\s+)?type\s+(\w+)/,
    /(?:pub\s+)?(?:static|const)\s+(\w+)/,
  ],
};

/**
 * Tree-sitter S-expression query strings that capture a named identifier at @name.
 * TypeScript and JavaScript share the same query string; the TypeScript-only patterns
 * (interface_declaration, type_alias_declaration) are no-ops in the JS grammar.
 */
const TS_JS_QUERY = `[
  (function_declaration name: (identifier) @name)
  (class_declaration name: (type_identifier) @name)
  (interface_declaration name: (type_identifier) @name)
  (type_alias_declaration name: (type_identifier) @name)
  (enum_declaration name: (identifier) @name)
  (lexical_declaration (variable_declarator name: (identifier) @name))
]`;

const AST_QUERIES: Record<string, string> = {
  typescript: TS_JS_QUERY,
  javascript: TS_JS_QUERY,
  python: `[
  (function_definition name: (identifier) @name)
  (class_definition name: (identifier) @name)
]`,
  go: `[
  (function_declaration name: (identifier) @name)
  (method_declaration name: (field_identifier) @name)
  (type_declaration (type_spec name: (type_identifier) @name))
]`,
  rust: `[
  (function_item name: (identifier) @name)
  (struct_item name: (type_identifier) @name)
  (enum_item name: (type_identifier) @name)
  (trait_item name: (type_identifier) @name)
  (impl_item type: (type_identifier) @name)
]`,
};

/**
 * Tree-sitter based go-to-definition within a single file.
 * Falls back to regex for unsupported languages.
 */
export async function goToDefinition(
  workspaceRoot: string,
  symbol: string,
  scopeFile: string,
  targetLine?: number,
  grammarLoader?: GrammarLoader | null,
): Promise<DefinitionResult> {
  const resolvedPath = validatePath(scopeFile, workspaceRoot);

  let content: string;
  try {
    content = readFileSync(resolvedPath, 'utf-8');
  } catch (err) {
    const e = err as NodeJS.ErrnoException;
    if (e.code === 'ENOENT') {
      throw AppError.internal(
        `Cannot read file: ${scopeFile} (not found).${suggestSiblings(resolvedPath, workspaceRoot)}`,
      );
    }
    throw AppError.internal(`Cannot read file: ${scopeFile} (${e.message})`);
  }

  const language = detectLanguage(resolvedPath) ?? 'unknown';

  // Use AST-based lookup when grammarLoader is available and language has an AST query.
  // NOTE: Some languages (e.g. Java, C, C#) have grammars but no AST_QUERIES entry;
  // checking AST_QUERIES[language] prevents routing them to astLookup() where they
  // would throw immediately. Those languages fall through to regexFallback instead.
  if (grammarLoader && AST_QUERIES[language] !== undefined) {
    try {
      return await astLookup(grammarLoader, symbol, content, language, targetLine);
    } catch {
      // Grammar unavailable or AST parse failed — fall through to regex
    }
  }

  // Language has no grammar or AST lookup failed — fall back to regex
  return regexFallback(symbol, content, language, targetLine);
}

/**
 * Tree-sitter AST query-based definition lookup.
 * Returns found:false (not a fallback to regex) when grammar is available but symbol not found.
 */
async function astLookup(
  grammarLoader: GrammarLoader,
  symbol: string,
  content: string,
  language: string,
  targetLine?: number,
): Promise<DefinitionResult> {
  const queryStr = AST_QUERIES[language];
  if (!queryStr) {
    // Defensive guard — caller checks AST_QUERIES[language] before calling astLookup()
    throw AppError.internal(`No AST query for language: ${language}`);
  }

  const parser = await grammarLoader.createParser(language);
  try {
    const tree = parser.parse(content);
    if (!tree) {
      throw AppError.internal(`tree-sitter returned null tree for language: ${language}`);
    }

    // loadLanguage is a cache hit here — createParser already loaded it above.
    const lang = await grammarLoader.loadLanguage(language);
    const query = new Query(lang, queryStr);
    let matches: ReturnType<typeof query.matches>;
    try {
      matches = query.matches(tree.rootNode);
    } finally {
      query.delete(); // free WASM memory — called on both success and exception paths
    }
    const lines = content.split('\n');

    for (const match of matches) {
      for (const capture of match.captures) {
        if (capture.name !== 'name') continue;
        if (capture.node.text !== symbol) continue;

        // The parent of the @name capture is the declaration node
        const declNode = capture.node.parent;
        if (!declNode) continue;

        const startLine = declNode.startPosition.row + 1; // 1-indexed
        const endLine = declNode.endPosition.row + 1;     // 1-indexed
        const text = lines.slice(startLine - 1, endLine).join('\n');

        const result: DefinitionResult = {
          found: true,
          symbol,
          type: declNode.type,
          startLine,
          endLine,
          text,
        };

        if (targetLine !== undefined) {
          result.boundaryLine = findEnclosingBoundary(lines, targetLine - 1);
        }

        return result;
      }
    }

    // No match found via AST — do NOT fall back to regex
    return {
      found: false,
      symbol,
      type: 'unknown',
      startLine: 0,
      endLine: 0,
      text: '',
    };
  } finally {
    parser.delete();
  }
}

function regexFallback(
  symbol: string,
  content: string,
  language: string,
  targetLine?: number,
): DefinitionResult {
  const patterns = DEFINITION_PATTERNS[language] ?? DEFINITION_PATTERNS['typescript'] ?? [];
  const lines = content.split('\n');

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const pattern of patterns) {
      const match = line.match(pattern);
      if (match && match[1] === symbol) {
        const endLine = findDefinitionEnd(lines, i, language);
        const text = lines.slice(i, endLine).join('\n');

        const result: DefinitionResult = {
          found: true,
          symbol,
          type: guessType(line),
          startLine: i + 1, // 1-indexed
          endLine,
          text,
        };

        if (targetLine !== undefined) {
          result.boundaryLine = findEnclosingBoundary(lines, targetLine - 1);
        }

        return result;
      }
    }
  }

  return {
    found: false,
    symbol,
    type: 'unknown',
    startLine: 0,
    endLine: 0,
    text: '',
  };
}

function findDefinitionEnd(lines: string[], startIdx: number, language: string): number {
  if (language === 'python') {
    const startIndent = lines[startIdx].search(/\S/);
    for (let i = startIdx + 1; i < lines.length; i++) {
      const line = lines[i];
      if (line.trim() === '') continue;
      const indent = line.search(/\S/);
      if (indent <= startIndent && line.trim() !== '') {
        return i;
      }
    }
    return lines.length;
  }

  // Brace-based languages: track { } depth
  let depth = 0;
  let foundOpenBrace = false;

  for (let i = startIdx; i < lines.length; i++) {
    const line = lines[i];
    for (const ch of line) {
      if (ch === '{') {
        depth++;
        foundOpenBrace = true;
      } else if (ch === '}') {
        depth--;
        if (foundOpenBrace && depth === 0) {
          return i + 1; // 1-indexed endLine (inclusive)
        }
      }
    }
    if (!foundOpenBrace && i > startIdx) {
      if (line.includes(';') || line.trim() === '') {
        return i + 1;
      }
    }
  }

  return lines.length;
}

function guessType(line: string): string {
  const trimmed = line.trim();

  if (trimmed.includes('function ') || trimmed.match(/^(?:async\s+)?def /)) return 'function_declaration';
  if (trimmed.includes('class ')) return 'class_declaration';
  if (trimmed.includes('interface ')) return 'interface_declaration';
  if (trimmed.includes('type ') && trimmed.includes('=')) return 'type_alias';
  if (trimmed.includes('enum ')) return 'enum_declaration';
  if (trimmed.match(/(?:const|let|var|static)\s/)) return 'variable_declaration';
  if (trimmed.match(/^(?:pub\s+)?(?:async\s+)?fn\s/)) return 'function_declaration';
  if (trimmed.match(/^(?:pub\s+)?struct\s/)) return 'struct_declaration';
  if (trimmed.match(/^(?:pub\s+)?trait\s/)) return 'trait_declaration';

  return 'declaration';
}

function findEnclosingBoundary(lines: string[], targetIdx: number): number {
  let depth = 0;

  for (let i = targetIdx; i >= 0; i--) {
    for (let j = lines[i].length - 1; j >= 0; j--) {
      if (lines[i][j] === '}') depth++;
      if (lines[i][j] === '{') {
        depth--;
        if (depth < 0) {
          let braceDepth = 1;
          for (let k = i; k < lines.length; k++) {
            const startJ = k === i ? j + 1 : 0;
            for (let l = startJ; l < lines[k].length; l++) {
              if (lines[k][l] === '{') braceDepth++;
              if (lines[k][l] === '}') {
                braceDepth--;
                if (braceDepth === 0) {
                  return k + 1; // 1-indexed
                }
              }
            }
          }
        }
      }
    }
  }

  return lines.length;
}
