import { describe, it, expect } from 'vitest';
import { validatePath, PathValidationError } from '../../../src/mcp/validation/path-validator.js';

describe('validatePath', () => {
  const workspaceRoot = '/workspace/my-repo';

  it('should accept a valid relative path', () => {
    const result = validatePath('src/index.ts', workspaceRoot);
    expect(result).toBe('/workspace/my-repo/src/index.ts');
  });

  it('should accept a nested relative path', () => {
    const result = validatePath('src/lib/utils/helper.ts', workspaceRoot);
    expect(result).toBe('/workspace/my-repo/src/lib/utils/helper.ts');
  });

  it('should accept a bare filename', () => {
    const result = validatePath('package.json', workspaceRoot);
    expect(result).toBe('/workspace/my-repo/package.json');
  });

  it('should reject absolute paths', () => {
    expect(() => validatePath('/etc/passwd', workspaceRoot)).toThrow(PathValidationError);
    expect(() => validatePath('/etc/passwd', workspaceRoot)).toThrow(/absolute/i);
  });

  it('should reject ../ traversal', () => {
    expect(() => validatePath('../../../etc/passwd', workspaceRoot)).toThrow(PathValidationError);
    expect(() => validatePath('../../../etc/passwd', workspaceRoot)).toThrow(/traversal/i);
  });

  it('should reject paths with ../ in the middle', () => {
    expect(() => validatePath('src/../../etc/passwd', workspaceRoot)).toThrow(PathValidationError);
  });

  it('should reject paths that resolve outside workspace root', () => {
    expect(() => validatePath('src/../../../outside', workspaceRoot)).toThrow(PathValidationError);
  });

  it('should accept paths with ./ prefix (current dir)', () => {
    const result = validatePath('./src/index.ts', workspaceRoot);
    expect(result).toBe('/workspace/my-repo/src/index.ts');
  });

  it('should reject empty path', () => {
    expect(() => validatePath('', workspaceRoot)).toThrow(PathValidationError);
  });

  it('should reject null bytes in path', () => {
    expect(() => validatePath('src/index\x00.ts', workspaceRoot)).toThrow(PathValidationError);
  });

  it('should handle workspace root with trailing slash', () => {
    const result = validatePath('src/index.ts', '/workspace/my-repo/');
    expect(result).toBe('/workspace/my-repo/src/index.ts');
  });

  it('should accept path already under workspace root', () => {
    const result = validatePath('/workspace/my-repo/src/index.ts', workspaceRoot);
    expect(result).toBe('/workspace/my-repo/src/index.ts');
  });

  it('should reject a path that starts with workspace root but escapes it', () => {
    expect(() => validatePath('/workspace/my-repo-evil/src/index.ts', workspaceRoot)).toThrow(PathValidationError);
  });
});
