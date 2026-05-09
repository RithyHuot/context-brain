import type { JsonRpcRequest, JsonRpcResponse, JsonRpcNotification } from '../types.js';

export type JsonRpcMessage = JsonRpcRequest | JsonRpcResponse | JsonRpcNotification;

/**
 * Parse a single JSON-RPC message from a raw string.
 * Validates the jsonrpc version field.
 */
export function parseJsonRpcMessage(raw: string): JsonRpcMessage {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`Invalid JSON: ${raw.slice(0, 200)}`);
  }

  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('JSON-RPC message must be an object');
  }

  const obj = parsed as Record<string, unknown>;

  if (!('jsonrpc' in obj)) {
    throw new Error('Missing required "jsonrpc" field');
  }

  if (obj.jsonrpc !== '2.0') {
    throw new Error(`Unsupported JSON-RPC version: ${obj.jsonrpc} (expected 2.0)`);
  }

  return obj as unknown as JsonRpcMessage;
}

/**
 * Serialize a JSON-RPC request (has id + method).
 */
export function serializeRequest(
  id: number | string,
  method: string,
  params?: Record<string, unknown>,
): string {
  const msg: Record<string, unknown> = { jsonrpc: '2.0', id, method };
  if (params !== undefined) {
    msg.params = params;
  }
  return JSON.stringify(msg);
}

/**
 * Serialize a JSON-RPC success response.
 */
export function serializeResponse(id: number | string | null, result: unknown): string {
  return JSON.stringify({ jsonrpc: '2.0', id, result });
}

/**
 * Serialize a JSON-RPC error response.
 */
export function serializeError(
  id: number | string | null,
  code: number,
  message: string,
  data?: unknown,
): string {
  const error: Record<string, unknown> = { code, message };
  if (data !== undefined) {
    error.data = data;
  }
  return JSON.stringify({ jsonrpc: '2.0', id, error });
}

/**
 * Serialize a JSON-RPC notification (no id).
 */
export function serializeNotification(
  method: string,
  params?: Record<string, unknown>,
): string {
  const msg: Record<string, unknown> = { jsonrpc: '2.0', method };
  if (params !== undefined) {
    msg.params = params;
  }
  return JSON.stringify(msg);
}
