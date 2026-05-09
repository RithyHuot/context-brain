
export interface ImportEdge {
  sourceFile: string;
  targetFile: string;
  importNames: string[];
}

/**
 * Extract import/require/from statements from source code.
 *
 * Uses regex-based parsing (not AST) for simplicity and speed.
 * Covers ES modules, CommonJS require, dynamic import(), Python imports,
 * Go imports, and re-exports.
 */
export function extractImports(code: string, sourceFile: string): ImportEdge[] {
  const edges: ImportEdge[] = [];

  // Process ES modules and CommonJS require in source order
  const esImportRegex =
    /import\s+(?:(\{[^}]+\})|(\*\s+as\s+\w+)|(\w+))\s+from\s+['"]([^'"]+)['"]/g;
  const requireRegex =
    /(?:const|let|var)\s+(?:(\{[^}]+\})|(\w+))\s*=\s*require\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  const dynamicImportRegex =
    /(?:await\s+)?import\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  const exportRegex =
    /export\s+(?:(\{[^}]+\})|(\*))?\s*from\s+['"]([^'"]+)['"]/g;

  // Create a combined regex to process all imports in order
  // We'll use a simpler approach: process different patterns with index tracking
  const allImportMatches: Array<{
    type: string;
    index: number;
    match: string[];
  }> = [];

  for (const match of code.matchAll(esImportRegex)) {
    allImportMatches.push({
      type: 'esImport',
      index: match.index!,
      match: Array.from(match),
    });
  }

  for (const match of code.matchAll(requireRegex)) {
    allImportMatches.push({
      type: 'require',
      index: match.index!,
      match: Array.from(match),
    });
  }

  for (const match of code.matchAll(dynamicImportRegex)) {
    allImportMatches.push({
      type: 'dynamicImport',
      index: match.index!,
      match: Array.from(match),
    });
  }

  for (const match of code.matchAll(exportRegex)) {
    allImportMatches.push({
      type: 'export',
      index: match.index!,
      match: Array.from(match),
    });
  }

  // Sort by position in source
  allImportMatches.sort((a, b) => a.index - b.index);

  // Process in order
  for (const item of allImportMatches) {
    const match = item.match;

    if (item.type === 'esImport') {
      const destructured = match[1];
      const starImport = match[2];
      const defaultImport = match[3];
      const target = match[4];

      if (destructured) {
        const names = destructured
          .replace(/[{}]/g, '')
          .split(',')
          .map((n) => n.trim().split(/\s+as\s+/)[0].trim())
          .filter(Boolean);
        edges.push({ sourceFile, targetFile: target, importNames: names });
      } else if (starImport) {
        edges.push({ sourceFile, targetFile: target, importNames: ['*'] });
      } else if (defaultImport) {
        edges.push({ sourceFile, targetFile: target, importNames: [defaultImport] });
      }
    } else if (item.type === 'require') {
      const destructured = match[1];
      const name = match[2];
      const target = match[3];

      if (destructured) {
        const names = destructured
          .replace(/[{}]/g, '')
          .split(',')
          .map((n) => n.trim().split(/\s*:\s*/)[0].trim())
          .filter(Boolean);
        edges.push({ sourceFile, targetFile: target, importNames: names });
      } else if (name) {
        edges.push({ sourceFile, targetFile: target, importNames: [name] });
      }
    } else if (item.type === 'dynamicImport') {
      const target = match[1];
      edges.push({ sourceFile, targetFile: target, importNames: ['*'] });
    } else if (item.type === 'export') {
      const destructured = match[1];
      const starExport = match[2];
      const target = match[3];

      if (destructured) {
        const names = destructured
          .replace(/[{}]/g, '')
          .split(',')
          .map((n) => n.trim().split(/\s+as\s+/)[0].trim())
          .filter(Boolean);
        edges.push({ sourceFile, targetFile: target, importNames: names });
      } else if (starExport) {
        edges.push({ sourceFile, targetFile: target, importNames: ['*'] });
      }
    }
  }

  // Go: imports (only for .go files)
  if (sourceFile.endsWith('.go')) {
    // Block imports: import ( ... )
    const goBlockRegex = /import\s*\(\s*([\s\S]*?)\s*\)/g;
    for (const blockMatch of code.matchAll(goBlockRegex)) {
      for (const line of blockMatch[1].split('\n')) {
        const lineMatch = line.match(/^\s*(?:([\w]+)\s+)?"([^"]+)"/);
        if (!lineMatch) continue;
        const alias = lineMatch[1];
        const target = lineMatch[2];
        edges.push({
          sourceFile,
          targetFile: target,
          importNames: [alias ?? target.split('/').pop()!],
        });
      }
    }

    // Single-line imports: import "pkg", import alias "pkg", import _ "pkg"
    const goSingleRegex = /^import\s+(?:([\w]+)\s+)?"([^"]+)"/gm;
    for (const match of code.matchAll(goSingleRegex)) {
      const alias = match[1];
      const target = match[2];
      edges.push({
        sourceFile,
        targetFile: target,
        importNames: [alias ?? target.split('/').pop()!],
      });
    }

    return edges;
  }

  // Python: from module import name1, name2 and import module
  // Process line-by-line to preserve order
  // Only if not already matched by JavaScript/TypeScript import patterns
  const pythonFromImportRegex = /from\s+([\w.]+)\s+import\s+(.+)/;
  const pythonImportRegex = /^import\s+([\w.]+)(?:\s|$|#)/; // Ensure end of import (not followed by "from")

  const lines = code.split('\n');
  for (const line of lines) {
    // Skip if this line already matched JavaScript import
    if (/^import\s+(?:\{.*\}|\*\s+as\s+\w+|\w+)\s+from\s+['"]/.test(line)) {
      continue;
    }

    let match = line.match(pythonFromImportRegex);
    if (match) {
      const target = match[1];
      const names = match[2]
        .split(',')
        .map((n) => n.trim().split(/\s+as\s+/)[0].trim())
        .filter(Boolean);
      edges.push({ sourceFile, targetFile: target, importNames: names });
      continue;
    }

    match = line.match(pythonImportRegex);
    if (match) {
      const target = match[1];
      if (!edges.some((e) => e.targetFile === target)) {
        edges.push({
          sourceFile,
          targetFile: target,
          importNames: [target.split('.').pop()!],
        });
      }
    }
  }

  return edges;
}
