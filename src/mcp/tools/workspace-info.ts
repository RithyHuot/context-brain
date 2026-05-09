import { existsSync, readFileSync } from 'node:fs';
import { join, basename } from 'node:path';

export interface WorkspaceInfoResult {
  repoPath: string;
  language: string;
  manifest: Record<string, unknown>;
}

const LANGUAGE_MARKERS: Array<[string, string]> = [
  ['tsconfig.json', 'typescript'],
  ['package.json', 'typescript'],
  ['pyproject.toml', 'python'],
  ['setup.py', 'python'],
  ['requirements.txt', 'python'],
  ['go.mod', 'go'],
  ['Cargo.toml', 'rust'],
  ['pom.xml', 'java'],
  ['build.gradle', 'java'],
  ['Gemfile', 'ruby'],
  ['composer.json', 'php'],
];

/**
 * Return workspace metadata: repo path, detected language, manifest info.
 */
export async function workspaceInfo(workspaceRoot: string): Promise<WorkspaceInfoResult> {
  const language = detectLanguage(workspaceRoot);
  const manifest = loadManifest(workspaceRoot);

  return {
    repoPath: workspaceRoot,
    language,
    manifest,
  };
}

function detectLanguage(repoPath: string): string {
  for (const [file, lang] of LANGUAGE_MARKERS) {
    try {
      if (existsSync(join(repoPath, file))) return lang;
    } catch {
      // Skip if filesystem access fails
    }
  }
  return 'unknown';
}

function loadManifest(repoPath: string): Record<string, unknown> {
  try {
    const pkgPath = join(repoPath, 'package.json');
    if (existsSync(pkgPath)) {
      const raw = readFileSync(pkgPath, 'utf-8');
      const pkg = JSON.parse(raw);
      return { name: pkg.name ?? basename(repoPath), version: pkg.version };
    }
  } catch {
    // Ignore parse errors
  }

  try {
    const cargoPath = join(repoPath, 'Cargo.toml');
    if (existsSync(cargoPath)) {
      const raw = readFileSync(cargoPath, 'utf-8');
      const nameMatch = raw.match(/^name\s*=\s*"(.+)"/m);
      return { name: nameMatch?.[1] ?? basename(repoPath) };
    }
  } catch {
    // Ignore
  }

  try {
    const goModPath = join(repoPath, 'go.mod');
    if (existsSync(goModPath)) {
      const raw = readFileSync(goModPath, 'utf-8');
      const moduleMatch = raw.match(/^module\s+(.+)/m);
      return { name: moduleMatch?.[1]?.trim() ?? basename(repoPath) };
    }
  } catch {
    // Ignore
  }

  return { name: basename(repoPath) };
}
