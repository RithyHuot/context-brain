import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { findSymbol } from '../../../src/mcp/tools/find-symbol.js';

describe('find_symbol', () => {
  let tempDir: string;

  beforeAll(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'mcp-find-symbol-'));

    mkdirSync(join(tempDir, 'src', 'lib'), { recursive: true });
    mkdirSync(join(tempDir, 'node_modules', 'pkg'), { recursive: true });
    mkdirSync(join(tempDir, '.hidden'), { recursive: true });
    mkdirSync(join(tempDir, 'dist'), { recursive: true });

    writeFileSync(
      join(tempDir, 'src', 'auth.ts'),
      `export function handleAuth(req: Request) {\n  return validateToken(req.headers);\n}\n`,
    );

    writeFileSync(
      join(tempDir, 'src', 'lib', 'utils.ts'),
      `export function handleAuth() {\n  // different handleAuth\n}\n\nexport function otherFunc() {}\n`,
    );

    writeFileSync(
      join(tempDir, 'src', 'index.ts'),
      `import { handleAuth } from './auth';\n\nhandleAuth(req);\n`,
    );

    writeFileSync(
      join(tempDir, 'node_modules', 'pkg', 'index.js'),
      `function handleAuth() {}\n`,
    );

    writeFileSync(
      join(tempDir, '.hidden', 'secret.ts'),
      `function handleAuth() {}\n`,
    );

    writeFileSync(
      join(tempDir, 'dist', 'bundle.js'),
      `function handleAuth() {}\n`,
    );
  });

  afterAll(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('should find symbol across workspace files', async () => {
    const results = await findSymbol(tempDir, 'handleAuth');
    expect(results.length).toBeGreaterThanOrEqual(3);
    const paths = results.map((r) => r.path);
    expect(paths.some((p) => p.includes('src/auth.ts'))).toBe(true);
    expect(paths.some((p) => p.includes('src/lib/utils.ts'))).toBe(true);
    expect(paths.some((p) => p.includes('src/index.ts'))).toBe(true);
  });

  it('should not search in node_modules', async () => {
    const results = await findSymbol(tempDir, 'handleAuth');
    const paths = results.map((r) => r.path);
    expect(paths.some((p) => p.includes('node_modules'))).toBe(false);
  });

  it('should not search in hidden directories', async () => {
    const results = await findSymbol(tempDir, 'handleAuth');
    const paths = results.map((r) => r.path);
    expect(paths.some((p) => p.includes('.hidden'))).toBe(false);
  });

  it('should not search in dist directory', async () => {
    const results = await findSymbol(tempDir, 'handleAuth');
    const paths = results.map((r) => r.path);
    expect(paths.some((p) => p.includes('dist/'))).toBe(false);
  });

  it('should return correct line numbers', async () => {
    const results = await findSymbol(tempDir, 'handleAuth');
    const authResult = results.find((r) => r.path.includes('src/auth.ts'));
    expect(authResult).toBeDefined();
    expect(authResult!.line).toBe(1);
    expect(authResult!.column).toBeGreaterThanOrEqual(0);
  });

  it('should match word boundaries only', async () => {
    const results = await findSymbol(tempDir, 'otherFunc');
    expect(results).toHaveLength(1);
    expect(results[0].path).toContain('utils.ts');
  });

  it('should return empty for non-existent symbol', async () => {
    const results = await findSymbol(tempDir, 'nonExistentSymbol');
    expect(results).toEqual([]);
  });

  it('should handle special chars in symbol name safely', async () => {
    const results = await findSymbol(tempDir, '../../../etc/passwd');
    expect(results).toEqual([]);
  });

  it('throws (rather than silently returning []) when symbolName is missing or empty', async () => {
    // The pre-fix silent-empty behavior was indistinguishable from "no match"
    // and was the primary suspect in the chat-side guess loop where the model
    // never recovered from a bad arg-name. We want a loud error so misuse is
    // immediately visible in tool-call logs and the model can correct.
    await expect(findSymbol(tempDir, '')).rejects.toThrow(/symbolName/);
    await expect(findSymbol(tempDir, '   ')).rejects.toThrow(/symbolName/);
    // @ts-expect-error — intentionally simulating the model passing the wrong key
    await expect(findSymbol(tempDir, undefined)).rejects.toThrow(/symbolName/);
  });
});
