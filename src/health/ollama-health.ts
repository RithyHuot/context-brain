import { logger } from '../lib/logger.js';
import { OllamaClient } from '../embedding/ollama-client.js';

export const REQUIRED_MODELS = [
  'nomic-embed-text-v2-moe',
  'phi4-mini:3.8b',
] as const;

export type OllamaHealthStatus = 'ok' | 'missing_models' | 'unavailable';

export interface OllamaHealthResult {
  status: OllamaHealthStatus;
  missingModels: string[];
}

export async function checkOllamaHealth(
  ollamaBaseUrl: string,
  requiredModels: readonly string[] = REQUIRED_MODELS,
): Promise<OllamaHealthResult> {
  const client = new OllamaClient({ baseUrl: ollamaBaseUrl });

  try {
    const tags = await client.listTags();
    const availableNames = tags.models.map((m) => m.name);

    const missingModels = requiredModels.filter((required) => {
      return !availableNames.some(
        (available) =>
          available === required ||
          available.startsWith(`${required}:`) ||
          available.split(':')[0] === required.split(':')[0],
      );
    });

    if (missingModels.length > 0) {
      logger.warn({ missingModels }, 'Ollama models missing');
      return { status: 'missing_models', missingModels: [...missingModels] };
    }

    return { status: 'ok', missingModels: [] };
  } catch (error) {
    logger.warn({ err: error }, 'Ollama health check failed');
    return { status: 'unavailable', missingModels: [] };
  }
}
