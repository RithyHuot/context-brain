import { describe, it, expect, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import {
  useRetrievalSettings,
  DEFAULT_RETRIEVAL_SETTINGS,
  STORAGE_KEY,
  __resetRetrievalSettingsCache,
} from '../../hooks/use-retrieval-settings';

describe('useRetrievalSettings', () => {
  beforeEach(() => {
    localStorage.clear();
    __resetRetrievalSettingsCache();
  });

  it('returns defaults when localStorage is empty', () => {
    const { result } = renderHook(() => useRetrievalSettings());
    expect(result.current[0]).toEqual(DEFAULT_RETRIEVAL_SETTINGS);
  });

  it('persists a patched field to localStorage', () => {
    const { result } = renderHook(() => useRetrievalSettings());
    act(() => {
      result.current[1]({ hydeEnabled: true });
    });
    expect(result.current[0].hydeEnabled).toBe(true);
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY)!);
    expect(raw.hydeEnabled).toBe(true);
  });

  it('patch merges rather than replaces — other fields keep their values', () => {
    const { result } = renderHook(() => useRetrievalSettings());
    act(() => {
      result.current[1]({ hydeEnabled: true });
    });
    act(() => {
      result.current[1]({ topK: 20 });
    });
    expect(result.current[0].hydeEnabled).toBe(true);
    expect(result.current[0].topK).toBe(20);
    expect(result.current[0].mmrEnabled).toBe(DEFAULT_RETRIEVAL_SETTINGS.mmrEnabled);
  });

  it('falls back to defaults when stored JSON is malformed', () => {
    localStorage.setItem(STORAGE_KEY, '{not valid json');
    const { result } = renderHook(() => useRetrievalSettings());
    expect(result.current[0]).toEqual(DEFAULT_RETRIEVAL_SETTINGS);
  });

  it('falls back to defaults when stored JSON has unexpected shape', () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ topK: 'not-a-number' }));
    const { result } = renderHook(() => useRetrievalSettings());
    expect(result.current[0]).toEqual(DEFAULT_RETRIEVAL_SETTINGS);
  });

  it('reset() clears the stored key and returns to defaults', () => {
    const { result } = renderHook(() => useRetrievalSettings());
    act(() => {
      result.current[1]({ hydeEnabled: true, topK: 42 });
    });
    expect(result.current[0].hydeEnabled).toBe(true);
    act(() => {
      result.current[2]();
    });
    expect(result.current[0]).toEqual(DEFAULT_RETRIEVAL_SETTINGS);
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it('updates when another tab writes to the same key (storage event)', () => {
    const { result } = renderHook(() => useRetrievalSettings());
    expect(result.current[0].hydeEnabled).toBe(false);

    act(() => {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...DEFAULT_RETRIEVAL_SETTINGS, hydeEnabled: true }));
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: STORAGE_KEY,
          newValue: JSON.stringify({ ...DEFAULT_RETRIEVAL_SETTINGS, hydeEnabled: true }),
        }),
      );
    });

    expect(result.current[0].hydeEnabled).toBe(true);
  });
});
