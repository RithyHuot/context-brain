#!/usr/bin/env node
import { readdirSync, copyFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';

const DEFAULT_GRAMMARS_DIR = join(homedir(), '.context-brain', 'grammars');
const GRAMMARS_DIR = resolve(process.env.GRAMMARS_DIR ?? DEFAULT_GRAMMARS_DIR);
const NODE_MODULES = resolve('node_modules');

// Languages whose tree-sitter npm packages we depend on
const LANGUAGES = [
  'typescript',
  'javascript',
  'python',
  'go',
  'rust',
  'java',
  'c',
  'cpp',
  'c-sharp',
  'ruby',
  'php',
];

mkdirSync(GRAMMARS_DIR, { recursive: true });

let copied = 0;
let skipped = 0;

for (const lang of LANGUAGES) {
  const pkg = join(NODE_MODULES, `tree-sitter-${lang}`);
  try {
    const wasmFiles = readdirSync(pkg).filter((f) => f.endsWith('.wasm'));
    for (const wasm of wasmFiles) {
      copyFileSync(join(pkg, wasm), join(GRAMMARS_DIR, wasm));
      console.log(`Copied ${wasm}`);
      copied++;
    }
  } catch {
    console.warn(`Skipping tree-sitter-${lang} (not installed)`);
    skipped++;
  }
}

console.log(`\nDone: ${copied} grammars copied, ${skipped} skipped.`);
console.log(`Destination: ${GRAMMARS_DIR}`);
