import { describe, it, expect } from 'vitest';

describe('extractImports', () => {
  it('should parse ES module import statements', async () => {
    const { extractImports } = await import('../../src/ingestion/import-graph.js');

    const code = `
import { foo, bar } from './utils';
import baz from '../lib/baz';
import * as all from './everything';
`;

    const result = extractImports(code, 'src/index.ts');

    expect(result).toHaveLength(3);
    expect(result[0]).toEqual({
      sourceFile: 'src/index.ts',
      targetFile: './utils',
      importNames: ['foo', 'bar'],
    });
    expect(result[1]).toEqual({
      sourceFile: 'src/index.ts',
      targetFile: '../lib/baz',
      importNames: ['baz'],
    });
    expect(result[2]).toEqual({
      sourceFile: 'src/index.ts',
      targetFile: './everything',
      importNames: ['*'],
    });
  });

  it('should parse require() calls', async () => {
    const { extractImports } = await import('../../src/ingestion/import-graph.js');

    const code = `
const fs = require('fs');
const { join } = require('path');
const utils = require('./utils');
`;

    const result = extractImports(code, 'src/app.js');

    expect(result).toHaveLength(3);
    expect(result[0]).toEqual({
      sourceFile: 'src/app.js',
      targetFile: 'fs',
      importNames: ['fs'],
    });
    expect(result[2]).toEqual({
      sourceFile: 'src/app.js',
      targetFile: './utils',
      importNames: ['utils'],
    });
  });

  it('should parse dynamic import()', async () => {
    const { extractImports } = await import('../../src/ingestion/import-graph.js');

    const code = `
const mod = await import('./dynamic-module');
`;

    const result = extractImports(code, 'src/loader.ts');

    expect(result).toHaveLength(1);
    expect(result[0].targetFile).toBe('./dynamic-module');
  });

  it('should parse Python from...import statements', async () => {
    const { extractImports } = await import('../../src/ingestion/import-graph.js');

    const code = `
from os.path import join, exists
import json
from . import utils
`;

    const result = extractImports(code, 'app/main.py');

    expect(result.length).toBeGreaterThanOrEqual(3);
    expect(result[0]).toEqual({
      sourceFile: 'app/main.py',
      targetFile: 'os.path',
      importNames: ['join', 'exists'],
    });
    expect(result[1]).toEqual({
      sourceFile: 'app/main.py',
      targetFile: 'json',
      importNames: ['json'],
    });
  });

  it('should handle files with no imports', async () => {
    const { extractImports } = await import('../../src/ingestion/import-graph.js');

    const code = 'const x = 1;\nconst y = 2;';
    const result = extractImports(code, 'src/constants.ts');

    expect(result).toEqual([]);
  });

  it('should handle re-exports', async () => {
    const { extractImports } = await import('../../src/ingestion/import-graph.js');

    const code = `
export { foo, bar } from './utils';
export * from './types';
`;

    const result = extractImports(code, 'src/index.ts');

    expect(result).toHaveLength(2);
    expect(result[0].targetFile).toBe('./utils');
    expect(result[1].targetFile).toBe('./types');
  });

  it('should parse Go single-line import statements', async () => {
    const { extractImports } = await import('../../src/ingestion/import-graph.js');

    const code = `
package main

import "fmt"
import "path/filepath"
import fp "path/filepath"
import _ "net/http/pprof"
`;

    const result = extractImports(code, 'main.go');

    expect(result).toHaveLength(4);
    expect(result[0]).toEqual({ sourceFile: 'main.go', targetFile: 'fmt', importNames: ['fmt'] });
    expect(result[1]).toEqual({ sourceFile: 'main.go', targetFile: 'path/filepath', importNames: ['filepath'] });
    expect(result[2]).toEqual({ sourceFile: 'main.go', targetFile: 'path/filepath', importNames: ['fp'] });
    expect(result[3]).toEqual({ sourceFile: 'main.go', targetFile: 'net/http/pprof', importNames: ['_'] });
  });

  it('should parse Go block import statements', async () => {
    const { extractImports } = await import('../../src/ingestion/import-graph.js');

    const code = `
package main

import (
\t"fmt"
\t"os"
\tfp "path/filepath"
\t_ "net/http/pprof"
)
`;

    const result = extractImports(code, 'cmd/server.go');

    expect(result).toHaveLength(4);
    expect(result[0]).toEqual({ sourceFile: 'cmd/server.go', targetFile: 'fmt', importNames: ['fmt'] });
    expect(result[1]).toEqual({ sourceFile: 'cmd/server.go', targetFile: 'os', importNames: ['os'] });
    expect(result[2]).toEqual({ sourceFile: 'cmd/server.go', targetFile: 'path/filepath', importNames: ['fp'] });
    expect(result[3]).toEqual({ sourceFile: 'cmd/server.go', targetFile: 'net/http/pprof', importNames: ['_'] });
  });

  it('should not extract Go-style bare imports from non-.go files', async () => {
    const { extractImports } = await import('../../src/ingestion/import-graph.js');

    // JS side-effect import — must not be misread as a Go import
    const code = 'import "reflect-metadata";';
    const result = extractImports(code, 'src/bootstrap.ts');

    expect(result).toEqual([]);
  });
});
