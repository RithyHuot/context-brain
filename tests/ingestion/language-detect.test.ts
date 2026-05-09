import { describe, it, expect } from 'vitest';

describe('detectLanguage', () => {
  it('should detect TypeScript files', async () => {
    const { detectLanguage } = await import('../../src/ingestion/language-detect.js');
    expect(detectLanguage('src/index.ts')).toBe('typescript');
    expect(detectLanguage('src/app.tsx')).toBe('typescript');
  });

  it('should detect JavaScript files', async () => {
    const { detectLanguage } = await import('../../src/ingestion/language-detect.js');
    expect(detectLanguage('app.js')).toBe('javascript');
    expect(detectLanguage('app.jsx')).toBe('javascript');
    expect(detectLanguage('app.mjs')).toBe('javascript');
    expect(detectLanguage('app.cjs')).toBe('javascript');
  });

  it('should detect Python files', async () => {
    const { detectLanguage } = await import('../../src/ingestion/language-detect.js');
    expect(detectLanguage('main.py')).toBe('python');
    expect(detectLanguage('setup.pyi')).toBe('python');
  });

  it('should detect Go files', async () => {
    const { detectLanguage } = await import('../../src/ingestion/language-detect.js');
    expect(detectLanguage('main.go')).toBe('go');
  });

  it('should detect Rust files', async () => {
    const { detectLanguage } = await import('../../src/ingestion/language-detect.js');
    expect(detectLanguage('lib.rs')).toBe('rust');
  });

  it('should detect Java files', async () => {
    const { detectLanguage } = await import('../../src/ingestion/language-detect.js');
    expect(detectLanguage('Main.java')).toBe('java');
  });

  it('should detect C/C++ files', async () => {
    const { detectLanguage } = await import('../../src/ingestion/language-detect.js');
    expect(detectLanguage('main.c')).toBe('c');
    expect(detectLanguage('main.h')).toBe('c');
    expect(detectLanguage('main.cpp')).toBe('cpp');
    expect(detectLanguage('main.hpp')).toBe('cpp');
    expect(detectLanguage('main.cc')).toBe('cpp');
  });

  it('should detect C# files', async () => {
    const { detectLanguage } = await import('../../src/ingestion/language-detect.js');
    expect(detectLanguage('Program.cs')).toBe('c_sharp');
  });

  it('should detect Ruby files', async () => {
    const { detectLanguage } = await import('../../src/ingestion/language-detect.js');
    expect(detectLanguage('app.rb')).toBe('ruby');
  });

  it('should detect PHP files', async () => {
    const { detectLanguage } = await import('../../src/ingestion/language-detect.js');
    expect(detectLanguage('index.php')).toBe('php');
  });

  it('should detect Markdown files', async () => {
    const { detectLanguage } = await import('../../src/ingestion/language-detect.js');
    expect(detectLanguage('README.md')).toBe('markdown');
    expect(detectLanguage('docs/guide.mdx')).toBe('markdown');
  });

  it('should return null for unknown extensions', async () => {
    const { detectLanguage } = await import('../../src/ingestion/language-detect.js');
    expect(detectLanguage('file.wasm')).toBeNull();
    expect(detectLanguage('file.png')).toBeNull();
  });

  it('should identify prose files', async () => {
    const { isProseFile } = await import('../../src/ingestion/language-detect.js');
    expect(isProseFile('notes.txt')).toBe(true);
    expect(isProseFile('server.log')).toBe(true);
    expect(isProseFile('app.ts')).toBe(false);
    expect(isProseFile('README.md')).toBe(false);
  });

  it('should map language to tree-sitter grammar name', async () => {
    const { getGrammarName } = await import('../../src/ingestion/language-detect.js');
    expect(getGrammarName('typescript')).toBe('typescript');
    expect(getGrammarName('javascript')).toBe('javascript');
    expect(getGrammarName('python')).toBe('python');
    expect(getGrammarName('go')).toBe('go');
    expect(getGrammarName('ruby')).toBe('ruby');
    expect(getGrammarName('c_sharp')).toBe('c_sharp');
    expect(getGrammarName('cpp')).toBe('cpp');
    expect(getGrammarName('markdown')).toBeNull();
  });
});
