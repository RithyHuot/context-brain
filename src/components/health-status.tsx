'use client';
import { useHealthReady } from '@/hooks/use-health';
import { classNames } from '@/lib/utils';
import type { ProviderStatusMap } from '@/lib/types';

/**
 * Which chat provider the fallback chain will reach first, given current
 * resolution state. Matches the backend chain order: claude → ollama → gemini.
 */
function activeProviderLabel(providers: ProviderStatusMap | undefined): string | null {
  if (!providers) return null;
  if (providers.claude === 'resolved') return 'Claude';
  if (providers.ollama === 'resolved') return 'Ollama (Claude not installed)';
  if (providers.gemini === 'resolved') return 'Gemini (Claude and Ollama not installed)';
  return 'None available';
}

export function HealthStatus() {
  const { data, isLoading, isError } = useHealthReady();
  const status = isLoading ? 'loading' : isError ? 'error' : data?.status ?? 'unknown';
  const ollamaStatus = data?.checks?.ollama;
  const ollamaOk = ollamaStatus === 'ok';
  const missingModels = data?.missingModels ?? [];
  const providerLabel = activeProviderLabel(data?.checks?.providers);

  return (
    <div data-testid="health-status" className="space-y-1">
      <div className="flex items-center gap-2 text-sm">
        <span
          className={classNames(
            'inline-block h-2 w-2 rounded-full shrink-0',
            status === 'ready' && 'bg-success',
            status === 'degraded' && 'bg-warning',
            status === 'not_ready' && 'bg-error',
            status === 'error' && 'bg-error',
            status === 'loading' && 'bg-text-muted animate-pulse',
            status === 'unknown' && 'bg-text-muted',
          )}
        />
        <span className="text-text-secondary">
          {status === 'ready' && 'All systems operational'}
          {status === 'degraded' && ollamaStatus === 'missing_models' && 'Models missing'}
          {status === 'degraded' && ollamaStatus === 'unavailable' && 'Ollama unavailable'}
          {status === 'degraded' && ollamaOk && 'Degraded'}
          {status === 'not_ready' && 'Database unavailable'}
          {status === 'error' && 'Backend unreachable'}
          {status === 'loading' && 'Checking...'}
          {status === 'unknown' && 'Unknown'}
        </span>
      </div>
      {providerLabel && (
        <p
          data-testid="health-status-provider"
          className="pl-4 text-xs text-text-muted"
        >
          Using: {providerLabel}
        </p>
      )}
      {missingModels.length > 0 && (
        <p
          className="pl-4 text-xs text-text-muted font-mono truncate"
          title={missingModels.map((m) => `ollama pull ${m}`).join('\n')}
        >
          {missingModels.length === 1
            ? `run: ollama pull ${missingModels[0]}`
            : `${missingModels.length} models missing (hover for details)`}
        </p>
      )}
    </div>
  );
}
