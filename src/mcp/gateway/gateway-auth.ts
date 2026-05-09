import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Per-turn HMAC tokens that gate access to the MCP HTTP gateway.
 *
 * A fresh token is minted per chat turn and expires after
 * `MCP_GATEWAY_TOKEN_TTL_MS` (default 5 min). The token binds a
 * collection ID so a token for collection A cannot be replayed against
 * collection B's gateway URL.
 *
 * Format: `<expiresAtMs>.<collectionId>.<hmacHex>`
 *  - `expiresAtMs`: absolute expiry in ms since epoch.
 *  - `collectionId`: the collection this token authorizes.
 *  - `hmacHex`: HMAC-SHA256 of `<expiresAtMs>.<collectionId>`, keyed with
 *    the shared secret. Comparison uses `timingSafeEqual` to avoid leaking
 *    the secret via response-time side channels.
 *
 * The token is opaque to the client — we only need the server side to
 * verify it. Payload is not encrypted because it carries no secrets (the
 * collection ID is already in the URL), only the expiry timestamp.
 */

export interface MintTokenInput {
  collectionId: string;
  secret: string;
  ttlMs: number;
  /** Injectable clock for tests. Defaults to Date.now(). */
  now?: number;
}

export interface VerifyResult {
  ok: boolean;
  reason?:
    | 'malformed'
    | 'expired'
    | 'collection_mismatch'
    | 'bad_signature';
}

export function mintToken({ collectionId, secret, ttlMs, now }: MintTokenInput): string {
  if (!secret) {
    throw new Error('mintToken: secret must be non-empty');
  }
  const expiresAt = (now ?? Date.now()) + ttlMs;
  const payload = `${expiresAt}.${collectionId}`;
  const signature = createHmac('sha256', secret).update(payload).digest('hex');
  return `${payload}.${signature}`;
}

export function verifyToken(
  token: string,
  expectedCollectionId: string,
  secret: string,
  now: number = Date.now(),
): VerifyResult {
  // Split exactly into three parts — HMAC hex never contains '.' so this
  // is unambiguous. A token with a different shape is treated as malformed.
  const parts = token.split('.');
  if (parts.length !== 3) return { ok: false, reason: 'malformed' };

  const [expiresAtStr, collectionId, providedHex] = parts;
  const expiresAt = Number(expiresAtStr);
  if (!Number.isFinite(expiresAt) || !collectionId || !providedHex) {
    return { ok: false, reason: 'malformed' };
  }

  // Compare HMAC before checking expiry or collection: prevents an attacker
  // from using error granularity to learn facts (e.g. "collection A has an
  // unexpired token but wrong signature" vs "no such signed token").
  const expectedPayload = `${expiresAtStr}.${collectionId}`;
  const expectedHex = createHmac('sha256', secret).update(expectedPayload).digest('hex');

  // timingSafeEqual requires equal-length buffers; mismatched length → bad.
  if (expectedHex.length !== providedHex.length) {
    return { ok: false, reason: 'bad_signature' };
  }
  const a = Buffer.from(expectedHex, 'utf-8');
  const b = Buffer.from(providedHex, 'utf-8');
  if (!timingSafeEqual(a, b)) {
    return { ok: false, reason: 'bad_signature' };
  }

  if (expiresAt <= now) {
    return { ok: false, reason: 'expired' };
  }

  if (collectionId !== expectedCollectionId) {
    return { ok: false, reason: 'collection_mismatch' };
  }

  return { ok: true };
}
