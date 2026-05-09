import { loadConfig } from '../config.js';
import { DEFAULT_SUMMARIZATION_MODEL } from '../summarization/chunk-summarizer.js';
import { checkOllamaHealth, type OllamaHealthStatus } from './ollama-health.js';
import type { ProviderStatusMap } from '../chat/cli-resolver.js';

export interface HealthReadyInput {
  postgresOk: boolean;
  redisOk: boolean;
  ollamaBaseUrl: string;
  rerankerOk?: boolean;
  /**
   * CLI provider resolution status. Surfaced so operators and the UI can tell
   * which chat provider the fallback chain will actually reach — e.g. a host
   * without `claude` on PATH silently falls through to Ollama otherwise.
   */
  providers?: ProviderStatusMap;
}

export interface HealthReadyResponse {
  status: 'ready' | 'degraded' | 'not_ready';
  checks: {
    postgres: 'ok' | 'unavailable';
    redis: 'ok' | 'unavailable';
    ollama: OllamaHealthStatus;
    reranker?: 'ok' | 'unavailable';
    providers?: ProviderStatusMap;
  };
  missingModels?: string[];
}

export async function buildHealthReadyResponse(
  input: HealthReadyInput,
): Promise<HealthReadyResponse> {
  const config = loadConfig();
  const requiredModels = [config.EMBEDDING_MODEL, DEFAULT_SUMMARIZATION_MODEL];
  const ollamaResult = await checkOllamaHealth(input.ollamaBaseUrl, requiredModels);

  const checks: HealthReadyResponse['checks'] = {
    postgres: input.postgresOk ? 'ok' : 'unavailable',
    redis: input.redisOk ? 'ok' : 'unavailable',
    ollama: ollamaResult.status,
  };

  if (input.rerankerOk !== undefined) {
    checks.reranker = input.rerankerOk ? 'ok' : 'unavailable';
  }

  if (input.providers) {
    checks.providers = input.providers;
  }

  const hardDepsOk = input.postgresOk && input.redisOk;
  if (!hardDepsOk) {
    return { status: 'not_ready', checks };
  }

  const softDepsOk =
    ollamaResult.status === 'ok' &&
    (input.rerankerOk === undefined || input.rerankerOk);

  const response: HealthReadyResponse = {
    status: softDepsOk ? 'ready' : 'degraded',
    checks,
  };

  if (ollamaResult.missingModels.length > 0) {
    response.missingModels = ollamaResult.missingModels;
  }

  return response;
}
