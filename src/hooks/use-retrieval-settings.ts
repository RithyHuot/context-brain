'use client';

import { useCallback, useSyncExternalStore } from 'react';

export interface RetrievalSettings {
  topK: number;
  hydeEnabled: boolean;
  mmrEnabled: boolean;
  queryExpansionEnabled: boolean;
  bypassCache: boolean;
}

export const DEFAULT_RETRIEVAL_SETTINGS: RetrievalSettings = {
  topK: 10,
  hydeEnabled: false,
  mmrEnabled: true,
  queryExpansionEnabled: true,
  bypassCache: false,
};

export const STORAGE_KEY = 'cb:retrieval-settings:v1';

function isRetrievalSettings(value: unknown): value is RetrievalSettings {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.topK === 'number' &&
    typeof v.hydeEnabled === 'boolean' &&
    typeof v.mmrEnabled === 'boolean' &&
    typeof v.queryExpansionEnabled === 'boolean' &&
    typeof v.bypassCache === 'boolean'
  );
}

function readSettings(): RetrievalSettings {
  if (typeof window === 'undefined') return DEFAULT_RETRIEVAL_SETTINGS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_RETRIEVAL_SETTINGS;
    const parsed = JSON.parse(raw);
    if (isRetrievalSettings(parsed)) return parsed;
    return DEFAULT_RETRIEVAL_SETTINGS;
  } catch {
    return DEFAULT_RETRIEVAL_SETTINGS;
  }
}

// Snapshot caching: useSyncExternalStore requires a stable reference between
// calls when the underlying data hasn't changed, or React logs a warning and
// re-renders thrash. We cache the last parsed snapshot and only re-parse when
// the raw string changes.
let cachedRaw: string | null | undefined = undefined;
let cachedSnapshot: RetrievalSettings = DEFAULT_RETRIEVAL_SETTINGS;

function getSnapshot(): RetrievalSettings {
  if (typeof window === 'undefined') return DEFAULT_RETRIEVAL_SETTINGS;
  const raw = window.localStorage.getItem(STORAGE_KEY);
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedSnapshot = readSettings();
  }
  return cachedSnapshot;
}

function getServerSnapshot(): RetrievalSettings {
  return DEFAULT_RETRIEVAL_SETTINGS;
}

/**
 * Test-only: clear the module-level snapshot cache. Tests that clear
 * `localStorage` between runs need this so the next `getSnapshot` call
 * re-reads instead of returning a stale cached object. Mirrors the
 * `resetConfig` / `resetDb` / `resetPipeline` pattern documented in CLAUDE.md.
 */
export function __resetRetrievalSettingsCache(): void {
  cachedRaw = undefined;
  cachedSnapshot = DEFAULT_RETRIEVAL_SETTINGS;
}

function subscribe(onChange: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY || e.key === null) onChange();
  };
  window.addEventListener('storage', handler);
  return () => window.removeEventListener('storage', handler);
}

// Same-tab listeners: the `storage` event only fires in *other* tabs. We
// dispatch a custom event after same-tab writes so components re-render.
const SAME_TAB_EVENT = 'cb:retrieval-settings:changed';

function sameTabSubscribe(onChange: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener(SAME_TAB_EVENT, onChange);
  return () => window.removeEventListener(SAME_TAB_EVENT, onChange);
}

function notifySameTab() {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(SAME_TAB_EVENT));
}

function combinedSubscribe(onChange: () => void): () => void {
  const offA = subscribe(onChange);
  const offB = sameTabSubscribe(onChange);
  return () => {
    offA();
    offB();
  };
}

export function useRetrievalSettings(): [
  RetrievalSettings,
  (patch: Partial<RetrievalSettings>) => void,
  () => void,
] {
  const settings = useSyncExternalStore(combinedSubscribe, getSnapshot, getServerSnapshot);

  const patch = useCallback((update: Partial<RetrievalSettings>) => {
    if (typeof window === 'undefined') return;
    try {
      const next: RetrievalSettings = { ...readSettings(), ...update };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      notifySameTab();
    } catch {
      // Safari private mode / quota exceeded — swallow silently.
    }
  }, []);

  const reset = useCallback(() => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.removeItem(STORAGE_KEY);
      notifySameTab();
    } catch {
      // noop
    }
  }, []);

  return [settings, patch, reset];
}
