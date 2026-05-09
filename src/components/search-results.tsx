import type { SearchResponse } from '@/lib/types';
import { rerankerTierLabel } from '@/lib/utils';
import { CodeBlock } from './code-block';

interface SearchResultsProps { response: SearchResponse; }

export function SearchResults({ response }: SearchResultsProps) {
  const { results, totalCandidates, rerankerTier, cacheHit, latencyMs } = response;
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-4 text-sm text-text-muted">
        <span>{results.length} results (from {totalCandidates} candidates)</span>
        <span>{latencyMs}ms</span>
        <span>Reranker: {rerankerTierLabel(rerankerTier)}</span>
        {cacheHit && <span className="rounded bg-brain-500/15 px-1.5 py-0.5 text-xs text-brain-300">cached</span>}
      </div>
      {results.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border-strong p-8 text-center">
          <p className="text-text-secondary">No results found</p>
          <p className="mt-1 text-sm text-text-muted">Try a different query or broaden your search</p>
        </div>
      ) : (
        <div className="space-y-3">
          {results.map((result, index) => {
            const meta = result.metadata;
            const language = typeof meta?.language === 'string' ? meta.language : 'text';
            const filepath = typeof meta?.filepath === 'string' ? meta.filepath : undefined;
            return <CodeBlock key={result.chunkId} code={result.content} language={language} filePath={filepath} rank={index + 1} />;
          })}
        </div>
      )}
    </div>
  );
}
