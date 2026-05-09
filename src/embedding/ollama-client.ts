import { logger } from '../lib/logger.js';

export class OllamaError extends Error {
  constructor(
    message: string,
    public readonly statusCode?: number,
  ) {
    super(message);
    this.name = 'OllamaError';
  }
}

export class OllamaConnectionError extends OllamaError {
  constructor(cause?: unknown) {
    super('Ollama connection failed: is Ollama running?');
    this.name = 'OllamaConnectionError';
    if (cause instanceof Error) this.cause = cause;
  }
}

export class OllamaModelNotFoundError extends OllamaError {
  constructor(public readonly model: string) {
    super(
      `Ollama model not found: ${model}. Run: ollama pull ${model}`,
      404,
    );
    this.name = 'OllamaModelNotFoundError';
  }
}

export class OllamaTimeoutError extends OllamaError {
  constructor() {
    super('Ollama request timed out');
    this.name = 'OllamaTimeoutError';
  }
}

export interface OllamaClientOptions {
  baseUrl: string;
  embedTimeoutMs?: number;
  generateTimeoutMs?: number;
}

export interface EmbedRequest {
  model: string;
  input: string[];
}

export interface EmbedResponse {
  model: string;
  embeddings: number[][];
}

export interface GenerateRequest {
  model: string;
  prompt: string;
  system?: string;
  stream?: boolean;
}

export interface GenerateResponse {
  model: string;
  response: string;
}

export interface OllamaTagsResponse {
  models: Array<{ name: string; model: string; size: number }>;
}

export class OllamaClient {
  private readonly baseUrl: string;
  private readonly embedTimeoutMs: number;
  private readonly generateTimeoutMs: number;

  constructor(options: OllamaClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.embedTimeoutMs = options.embedTimeoutMs ?? 120_000;
    this.generateTimeoutMs = options.generateTimeoutMs ?? 60_000;
  }

  async embed(request: EmbedRequest): Promise<EmbedResponse> {
    return this.request<EmbedResponse>('/api/embed', {
      method: 'POST',
      body: { model: request.model, input: request.input },
      timeoutMs: this.embedTimeoutMs,
      modelForError: request.model,
    });
  }

  async generate(request: GenerateRequest): Promise<GenerateResponse> {
    return this.request<GenerateResponse>('/api/generate', {
      method: 'POST',
      body: {
        model: request.model,
        prompt: request.prompt,
        system: request.system,
        stream: false,
      },
      timeoutMs: this.generateTimeoutMs,
      modelForError: request.model,
    });
  }

  async listTags(): Promise<OllamaTagsResponse> {
    return this.request<OllamaTagsResponse>('/api/tags', {
      method: 'GET',
      timeoutMs: 10_000,
    });
  }

  private async request<T>(
    path: string,
    opts: {
      method: string;
      body?: Record<string, unknown>;
      timeoutMs: number;
      modelForError?: string;
    },
  ): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs);

    try {
      const fetchOpts: RequestInit = {
        method: opts.method,
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
      };
      if (opts.body) {
        fetchOpts.body = JSON.stringify(opts.body);
      }

      const response = await fetch(url, fetchOpts);

      if (!response.ok) {
        if (response.status === 404 && opts.modelForError) {
          throw new OllamaModelNotFoundError(opts.modelForError);
        }
        const body = await response.text();
        throw new OllamaError(
          `Ollama API error (${response.status}): ${body}`,
          response.status,
        );
      }

      return (await response.json()) as T;
    } catch (error) {
      if (error instanceof OllamaError) throw error;
      if (
        error instanceof DOMException &&
        error.name === 'AbortError'
      ) {
        throw new OllamaTimeoutError();
      }
      throw new OllamaConnectionError(error);
    } finally {
      clearTimeout(timer);
    }
  }
}
