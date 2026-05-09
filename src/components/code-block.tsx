'use client';
import { useEffect, useRef } from 'react';
import Prism from 'prismjs';
import 'prismjs/components/prism-typescript';
import 'prismjs/components/prism-javascript';
import 'prismjs/components/prism-python';
import 'prismjs/components/prism-go';
import 'prismjs/components/prism-rust';
import 'prismjs/components/prism-java';
import 'prismjs/components/prism-json';
import 'prismjs/components/prism-markdown';
import 'prismjs/components/prism-bash';

interface CodeBlockProps {
  code: string;
  language?: string;
  filePath?: string;
  rank?: number;
}

function mapLanguage(lang: string): string {
  const map: Record<string, string> = { ts: 'typescript', tsx: 'typescript', js: 'javascript', jsx: 'javascript', py: 'python', rs: 'rust', rb: 'ruby', md: 'markdown', sh: 'bash' };
  return map[lang] ?? lang;
}

export function CodeBlock({ code, language = 'text', filePath, rank }: CodeBlockProps) {
  const codeRef = useRef<HTMLElement>(null);
  useEffect(() => { if (codeRef.current) Prism.highlightElement(codeRef.current); }, [code, language]);
  const prismLanguage = mapLanguage(language);
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-surface shadow-sm">
      {(filePath || rank !== undefined) && (
        <div className="flex items-center justify-between border-b border-border bg-surface-secondary px-4 py-2">
          {filePath && <span className="font-mono text-xs text-text-secondary">{filePath}</span>}
          {rank !== undefined && <span className="rounded-full bg-brain-500/15 px-2 py-0.5 text-xs font-medium text-brain-300">#{rank}</span>}
        </div>
      )}
      <pre className="overflow-x-auto p-4 text-sm">
        <code ref={codeRef} className={`language-${prismLanguage}`}>{code}</code>
      </pre>
    </div>
  );
}
