import { describe, it, expect } from 'vitest';
import { formatRelativeTime, formatFileSize, formatDuration, truncate } from '@/lib/utils';

describe('utils', () => {
  describe('formatRelativeTime', () => {
    it('should format a recent timestamp as "just now"', () => {
      const now = new Date().toISOString();
      expect(formatRelativeTime(now)).toBe('just now');
    });

    it('should return "Never" for null', () => {
      expect(formatRelativeTime(null)).toBe('Never');
    });
  });

  describe('formatFileSize', () => {
    it('should format bytes', () => {
      expect(formatFileSize(500)).toBe('500 B');
    });

    it('should format kilobytes', () => {
      expect(formatFileSize(1536)).toBe('1.5 KB');
    });

    it('should format megabytes', () => {
      expect(formatFileSize(2_621_440)).toBe('2.5 MB');
    });
  });

  describe('formatDuration', () => {
    it('should format milliseconds to human-readable', () => {
      expect(formatDuration(500)).toBe('0.5s');
      expect(formatDuration(65000)).toBe('1m 5s');
    });
  });

  describe('truncate', () => {
    it('should truncate long strings', () => {
      expect(truncate('Hello, World!', 5)).toBe('Hello...');
    });

    it('should return short strings unchanged', () => {
      expect(truncate('Hi', 10)).toBe('Hi');
    });
  });
});
