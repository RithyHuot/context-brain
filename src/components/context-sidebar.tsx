'use client';

interface Source { documentId: string; name: string; score: number; used?: boolean; }
interface ContextSidebarProps { sources: Source[]; }

export function ContextSidebar({ sources }: ContextSidebarProps) {
  if (sources.length === 0) return null;
  const usedCount = sources.filter((s) => s.used).length;
  return (
    <div className="w-64 border-l border-border bg-surface-secondary flex flex-col shrink-0">
      <div className="px-3 py-2.5 border-b border-border">
        <h3 className="text-xs font-semibold text-text-primary uppercase tracking-wider">Sources</h3>
        <p className="text-xs text-text-muted mt-0.5">{usedCount} used · {sources.length} retrieved</p>
      </div>
      <div className="flex-1 overflow-y-auto p-2.5 space-y-1.5">
        {sources.map((source, i) => {
          const id = `${source.documentId}-${i}`;
          return (
            <div
              key={id}
              className={`rounded-lg border bg-surface-tertiary ${source.used ? 'border-brain-500/30' : 'border-border'}`}
            >
              <div className="p-3">
                <div className="flex items-start justify-between gap-1">
                  <p className="text-xs font-medium text-text-primary truncate flex-1" title={source.name}>
                    {source.name.split('/').pop() ?? source.name}
                  </p>
                  {source.used && (
                    <span className="shrink-0 rounded-full bg-brain-500/15 px-1.5 py-0.5 text-xs font-medium text-brain-300">Used</span>
                  )}
                </div>
                <p className="text-xs text-text-muted truncate mt-0.5">{source.name}</p>
                <div className="mt-1.5 flex items-center gap-2">
                  <div className="flex-1 h-1 bg-surface-tertiary rounded-full overflow-hidden">
                    <div className="h-full bg-brain-500 rounded-full" style={{ width: `${Math.round(source.score * 100)}%` }} />
                  </div>
                  <span className="text-xs text-text-muted shrink-0">{Math.round(source.score * 100)}%</span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
