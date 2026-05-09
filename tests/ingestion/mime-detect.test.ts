import { describe, it, expect } from 'vitest';

describe('detectMimeType', () => {
  it('should detect TypeScript MIME type', async () => {
    const { detectMimeType } = await import('../../src/ingestion/mime-detect.js');
    expect(detectMimeType('index.ts')).toBe('text/x-typescript');
  });

  it('should detect JavaScript MIME type', async () => {
    const { detectMimeType } = await import('../../src/ingestion/mime-detect.js');
    expect(detectMimeType('app.js')).toBe('text/javascript');
  });

  it('should detect Markdown MIME type', async () => {
    const { detectMimeType } = await import('../../src/ingestion/mime-detect.js');
    expect(detectMimeType('README.md')).toBe('text/markdown');
  });

  it('should detect Python MIME type', async () => {
    const { detectMimeType } = await import('../../src/ingestion/mime-detect.js');
    expect(detectMimeType('main.py')).toBe('text/x-python');
  });

  it('should detect Go MIME type', async () => {
    const { detectMimeType } = await import('../../src/ingestion/mime-detect.js');
    expect(detectMimeType('main.go')).toBe('text/x-go');
  });

  it('should detect Ruby MIME type', async () => {
    const { detectMimeType } = await import('../../src/ingestion/mime-detect.js');
    expect(detectMimeType('app.rb')).toBe('text/x-ruby');
  });

  it('should detect JSON MIME type', async () => {
    const { detectMimeType } = await import('../../src/ingestion/mime-detect.js');
    expect(detectMimeType('package.json')).toBe('application/json');
  });

  it('should detect YAML MIME type', async () => {
    const { detectMimeType } = await import('../../src/ingestion/mime-detect.js');
    expect(detectMimeType('config.yml')).toBe('text/yaml');
    expect(detectMimeType('config.yaml')).toBe('text/yaml');
  });

  it('should fallback to text/plain for unknown text files', async () => {
    const { detectMimeType } = await import('../../src/ingestion/mime-detect.js');
    expect(detectMimeType('Makefile')).toBe('text/plain');
    expect(detectMimeType('unknown.xyz')).toBe('text/plain');
  });

  it('should detect document type from filename', async () => {
    const { detectDocumentType } = await import('../../src/ingestion/mime-detect.js');
    expect(detectDocumentType('index.ts')).toBe('code');
    expect(detectDocumentType('main.go')).toBe('code');
    expect(detectDocumentType('app.rb')).toBe('code');
    expect(detectDocumentType('README.md')).toBe('markdown');
    expect(detectDocumentType('data.json')).toBe('text');
    expect(detectDocumentType('notes.txt')).toBe('text');
  });
});
