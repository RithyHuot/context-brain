import { Parser, Language } from 'web-tree-sitter';
import { join, resolve, relative } from 'node:path';
import { logger } from '../../lib/logger.js';
import { getGrammarName } from '../language-detect.js';

/**
 * Manages tree-sitter WASM grammar loading with caching.
 *
 * Each grammar is loaded once and reused. Parser instances are
 * created per-parse operation and should be disposed after use.
 */
export class GrammarLoader {
  private initialized = false;
  private languageCache = new Map<string, Language>();
  private initPromise: Promise<void> | null = null;
  private readonly resolvedGrammarsDir: string;

  constructor(grammarsDir: string) {
    this.resolvedGrammarsDir = resolve(grammarsDir);
  }

  /**
   * Ensure tree-sitter WASM runtime is initialized.
   * Safe to call multiple times — only initializes once.
   */
  private async ensureInit(): Promise<void> {
    if (this.initialized) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = Parser.init().then(() => {
      this.initialized = true;
      logger.info('Tree-sitter WASM runtime initialized');
    });

    return this.initPromise;
  }

  /**
   * Resolve a language name to its WASM file path.
   * Validates the language against known grammar names and ensures
   * the resolved path stays within the grammars directory.
   */
  private getWasmPath(language: string): string {
    const grammarName = getGrammarName(language);
    if (!grammarName) {
      throw new Error(`Unknown tree-sitter grammar language: ${language}`);
    }

    const wasmPath = resolve(this.resolvedGrammarsDir, `tree-sitter-${grammarName}.wasm`);
    if (!wasmPath.startsWith(this.resolvedGrammarsDir + '/') && wasmPath !== this.resolvedGrammarsDir) {
      throw new Error(`Grammar path escapes grammars directory: ${wasmPath}`);
    }

    return wasmPath;
  }

  /**
   * Load a language grammar. Returns a cached instance if already loaded.
   */
  async loadLanguage(language: string): Promise<Language> {
    const cached = this.languageCache.get(language);
    if (cached) return cached;

    await this.ensureInit();

    const wasmPath = this.getWasmPath(language);
    logger.debug({ language, wasmPath }, 'Loading tree-sitter grammar');

    const lang = await Language.load(wasmPath);
    this.languageCache.set(language, lang);

    return lang;
  }

  /**
   * Create a new parser instance configured for the given language.
   * Caller is responsible for calling parser.delete() when done.
   */
  async createParser(language: string): Promise<Parser> {
    const lang = await this.loadLanguage(language);
    const parser = new Parser();
    parser.setLanguage(lang);
    return parser;
  }

  /**
   * Check if a grammar is already loaded in cache.
   */
  isLanguageLoaded(language: string): boolean {
    return this.languageCache.has(language);
  }

  /**
   * Clear all cached languages and reset initialization state.
   */
  clear(): void {
    this.languageCache.clear();
    this.initialized = false;
    this.initPromise = null;
  }
}
