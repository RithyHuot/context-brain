import { describe, it, expect } from 'vitest';
import { mintToken, verifyToken } from '../../../src/mcp/gateway/gateway-auth.js';

const SECRET = 'unit-test-secret-please-never-use-in-prod';
const OTHER_SECRET = 'a-different-secret-than-the-minting-one';
const COLLECTION = '3941e56f-70fd-40b2-95dc-9e7b25adcd1c';

describe('gateway-auth', () => {
  it('round-trips a valid token', () => {
    const now = 1_000_000_000_000;
    const token = mintToken({ collectionId: COLLECTION, secret: SECRET, ttlMs: 60_000, now });
    const result = verifyToken(token, COLLECTION, SECRET, now + 1_000);
    expect(result).toEqual({ ok: true });
  });

  it('rejects a malformed token (wrong shape)', () => {
    expect(verifyToken('not-a-token', COLLECTION, SECRET).ok).toBe(false);
    expect(verifyToken('a.b', COLLECTION, SECRET).ok).toBe(false);
    expect(verifyToken('', COLLECTION, SECRET).ok).toBe(false);
    expect(verifyToken(`${Date.now()}.${COLLECTION}.`, COLLECTION, SECRET).ok).toBe(false);
  });

  it('rejects a token past its expiry', () => {
    const now = 1_000_000_000_000;
    const token = mintToken({ collectionId: COLLECTION, secret: SECRET, ttlMs: 60_000, now });
    const result = verifyToken(token, COLLECTION, SECRET, now + 60_001);
    expect(result).toEqual({ ok: false, reason: 'expired' });
  });

  it('rejects a token issued for a different collection', () => {
    const now = 1_000_000_000_000;
    const token = mintToken({ collectionId: COLLECTION, secret: SECRET, ttlMs: 60_000, now });
    const result = verifyToken(token, 'ba9e4364-feae-4d0d-aada-30d8048b29fb', SECRET, now + 1_000);
    expect(result).toEqual({ ok: false, reason: 'collection_mismatch' });
  });

  it('rejects a token signed with a different secret', () => {
    const now = 1_000_000_000_000;
    const token = mintToken({ collectionId: COLLECTION, secret: SECRET, ttlMs: 60_000, now });
    const result = verifyToken(token, COLLECTION, OTHER_SECRET, now + 1_000);
    expect(result).toEqual({ ok: false, reason: 'bad_signature' });
  });

  it('rejects a tampered payload (expiry bumped forward)', () => {
    const now = 1_000_000_000_000;
    const token = mintToken({ collectionId: COLLECTION, secret: SECRET, ttlMs: 60_000, now });
    const parts = token.split('.');
    const tampered = `${Number(parts[0]) + 10_000_000}.${parts[1]}.${parts[2]}`;
    const result = verifyToken(tampered, COLLECTION, SECRET, now + 1_000);
    expect(result).toEqual({ ok: false, reason: 'bad_signature' });
  });

  it('rejects a tampered signature (flipped last char)', () => {
    const now = 1_000_000_000_000;
    const token = mintToken({ collectionId: COLLECTION, secret: SECRET, ttlMs: 60_000, now });
    const last = token.slice(-1);
    const flipped = token.slice(0, -1) + (last === 'a' ? 'b' : 'a');
    const result = verifyToken(flipped, COLLECTION, SECRET, now + 1_000);
    expect(result).toEqual({ ok: false, reason: 'bad_signature' });
  });

  it('refuses to mint a token with an empty secret', () => {
    expect(() => mintToken({ collectionId: COLLECTION, secret: '', ttlMs: 60_000 })).toThrow(
      /secret must be non-empty/,
    );
  });
});
