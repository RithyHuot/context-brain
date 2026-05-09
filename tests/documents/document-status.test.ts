import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  DocumentStatus,
  isValidTransition,
  transitionDocumentStatus,
} from '../../src/documents/document-status.js';

vi.mock('../../src/lib/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

// Mock the database module
const mockSet = vi.fn();
const mockWhere = vi.fn();
const mockReturning = vi.fn();
const mockUpdate = vi.fn();

vi.mock('../../src/db/index.js', () => ({
  getDb: () => ({
    update: mockUpdate,
  }),
}));

describe('DocumentStatus', () => {
  describe('isValidTransition', () => {
    it.each([
      ['unprocessed', 'processing'],
      ['processing', 'indexed'],
      ['processing', 'error'],
      ['error', 'processing'],
      ['error', 'unprocessed'],
      ['indexed', 'unprocessed'],
      ['indexed', 'archived'],
    ] as [DocumentStatus, DocumentStatus][])(
      'should allow %s -> %s',
      (from, to) => {
        expect(isValidTransition(from, to)).toBe(true);
      },
    );

    it.each([
      ['unprocessed', 'indexed'],
      ['unprocessed', 'error'],
      ['processing', 'unprocessed'],
      ['indexed', 'error'],
      ['archived', 'processing'],
    ] as [DocumentStatus, DocumentStatus][])(
      'should reject %s -> %s',
      (from, to) => {
        expect(isValidTransition(from, to)).toBe(false);
      },
    );
  });

  describe('transitionDocumentStatus', () => {
    beforeEach(() => {
      mockUpdate.mockReset();
      mockSet.mockReset();
      mockWhere.mockReset();
      mockReturning.mockReset();

      mockReturning.mockResolvedValue([{ id: 'doc-1', status: 'processing' }]);
      mockWhere.mockReturnValue({ returning: mockReturning });
      mockSet.mockReturnValue({ where: mockWhere });
      mockUpdate.mockReturnValue({ set: mockSet });
    });

    it('should update document status in the database', async () => {
      await transitionDocumentStatus({
        documentId: 'doc-1',
        from: 'unprocessed',
        to: 'processing',
      });

      expect(mockUpdate).toHaveBeenCalled();
    });

    it('should throw on invalid transition', async () => {
      await expect(
        transitionDocumentStatus({
          documentId: 'doc-1',
          from: 'unprocessed',
          to: 'indexed',
        }),
      ).rejects.toThrow('Invalid status transition: unprocessed -> indexed');
    });

    it('should set errorMessage when transitioning to error', async () => {
      mockReturning.mockResolvedValue([
        { id: 'doc-1', status: 'error', errorMessage: 'Ollama down' },
      ]);

      await transitionDocumentStatus({
        documentId: 'doc-1',
        from: 'processing',
        to: 'error',
        errorMessage: 'Ollama down',
      });

      expect(mockSet).toHaveBeenCalledWith(
        expect.objectContaining({
          errorMessage: 'Ollama down',
        }),
      );
    });

    it('should clear errorMessage when transitioning away from error', async () => {
      await transitionDocumentStatus({
        documentId: 'doc-1',
        from: 'error',
        to: 'processing',
      });

      expect(mockSet).toHaveBeenCalledWith(
        expect.objectContaining({
          errorMessage: null,
        }),
      );
    });

    it('should throw a validation error when zero rows updated (concurrent status change)', async () => {
      mockReturning.mockResolvedValue([]);

      await expect(
        transitionDocumentStatus({
          documentId: 'doc-1',
          from: 'unprocessed',
          to: 'processing',
        }),
      ).rejects.toThrow("Status transition conflict: document doc-1 was not in expected state 'unprocessed'");
    });
  });
});
