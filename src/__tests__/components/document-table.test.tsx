import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DocumentTable } from '@/components/document-table';
import type { Document } from '@/lib/types';

const mockDocuments: Document[] = [
  { id: '1', collectionId: 'c1', name: 'auth.ts', mimeType: 'text/x-typescript', content: '', contentHash: 'abc123', documentType: 'code', source: 'local-repo', metadata: null, status: 'indexed', errorMessage: null, tokenCount: 500, createdAt: '2026-04-13T10:00:00Z', updatedAt: '2026-04-13T10:00:00Z' },
  { id: '2', collectionId: 'c1', name: 'broken.js', mimeType: 'text/javascript', content: '', contentHash: null, documentType: 'code', source: 'upload', metadata: null, status: 'error', errorMessage: 'Chunking failed: unsupported syntax', tokenCount: null, createdAt: '2026-04-13T11:00:00Z', updatedAt: '2026-04-13T11:00:00Z' },
];

describe('DocumentTable', () => {
  it('should render document rows', () => {
    render(<DocumentTable documents={mockDocuments} onDelete={vi.fn()} />);
    expect(screen.getByText('auth.ts')).toBeInTheDocument();
    expect(screen.getByText('broken.js')).toBeInTheDocument();
  });

  it('should display status badges', () => {
    render(<DocumentTable documents={mockDocuments} onDelete={vi.fn()} />);
    expect(screen.getByText('Indexed')).toBeInTheDocument();
    expect(screen.getByText('Error')).toBeInTheDocument();
  });

  it('should show error message for failed documents', () => {
    render(<DocumentTable documents={mockDocuments} onDelete={vi.fn()} />);
    expect(screen.getByText('Chunking failed: unsupported syntax')).toBeInTheDocument();
  });

  it('should call onDelete', async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn();
    render(<DocumentTable documents={mockDocuments} onDelete={onDelete} />);
    const deleteButtons = screen.getAllByLabelText('Delete document');
    await user.click(deleteButtons[0]);
    expect(onDelete).toHaveBeenCalledWith('1');
  });
});
