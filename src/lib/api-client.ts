import type { ApiError } from './types';

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: Array<{ path: string; message: string }>;

  constructor(status: number, body: ApiError) {
    super(body.error.message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = body.error.code;
    this.details = body.error.details;
  }
}

async function handleResponse<T>(response: Response): Promise<T> {
  if (response.status === 204) {
    return null as T;
  }

  if (!response.ok) {
    let body: ApiError;
    try {
      const clone = response.clone();
      body = await clone.json();
    } catch {
      body = {
        error: {
          code: 'UNKNOWN_ERROR',
          message: `Request failed with status ${response.status}`,
        },
      };
    }
    throw new ApiClientError(response.status, body);
  }

  return response.json() as Promise<T>;
}

function buildHeaders(isJson: boolean): HeadersInit {
  const headers: HeadersInit = {};
  if (isJson) {
    headers['Content-Type'] = 'application/json';
  }
  return headers;
}

export const apiClient = {
  async get<T>(url: string, params?: Record<string, string | number | undefined>): Promise<T> {
    const searchParams = new URLSearchParams();
    if (params) {
      for (const [key, value] of Object.entries(params)) {
        if (value !== undefined) {
          searchParams.set(key, String(value));
        }
      }
    }
    const queryString = searchParams.toString();
    const fullUrl = queryString ? `${url}?${queryString}` : url;

    const response = await fetch(fullUrl, {
      method: 'GET',
      headers: buildHeaders(false),
    });
    return handleResponse<T>(response);
  },

  async post<T>(url: string, body?: unknown): Promise<T> {
    const hasBody = body !== undefined && body !== null;
    const response = await fetch(url, {
      method: 'POST',
      headers: buildHeaders(hasBody),
      body: hasBody ? JSON.stringify(body) : undefined,
    });
    return handleResponse<T>(response);
  },

  async put<T>(url: string, body: unknown): Promise<T> {
    const response = await fetch(url, {
      method: 'PUT',
      headers: buildHeaders(true),
      body: JSON.stringify(body),
    });
    return handleResponse<T>(response);
  },

  async patch<T>(url: string, body: unknown): Promise<T> {
    const response = await fetch(url, {
      method: 'PATCH',
      headers: buildHeaders(true),
      body: JSON.stringify(body),
    });
    return handleResponse<T>(response);
  },

  async delete<T>(url: string, params?: Record<string, string>): Promise<T> {
    const searchParams = new URLSearchParams();
    if (params) {
      for (const [key, value] of Object.entries(params)) {
        searchParams.set(key, value);
      }
    }
    const queryString = searchParams.toString();
    const fullUrl = queryString ? `${url}?${queryString}` : url;

    const response = await fetch(fullUrl, {
      method: 'DELETE',
      headers: buildHeaders(false),
    });
    return handleResponse<T>(response);
  },

  async upload<T>(url: string, formData: FormData): Promise<T> {
    const response = await fetch(url, {
      method: 'POST',
      body: formData,
      // Do NOT set Content-Type — browser sets multipart boundary automatically
    });
    return handleResponse<T>(response);
  },
};
