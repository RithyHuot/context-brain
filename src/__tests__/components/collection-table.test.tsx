import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CollectionTable } from '@/components/collection-table';
import type { Collection } from '@/lib/types';

const mockCollections: Collection[] = [{
  id: '1', name: 'My Project', description: 'A test project',
  embeddingProvider: 'ollama', embeddingModel: 'nomic-embed-text-v2-moe', embeddingDimensions: 768,
  chunkingConfig: { strategy: 'code', maxChunkSize: 1500, overlap: 200, summarizeChunks: true },
  sourcePath: '/workspace/project', lastSyncedAt: '2026-04-13T10:00:00Z',
  metadata: null, createdAt: '2026-04-12T10:00:00Z', updatedAt: '2026-04-13T10:00:00Z',
}];

describe('CollectionTable', () => {
  it('should render collection rows', () => {
    render(<CollectionTable collections={mockCollections} isLoading={false} onDelete={vi.fn()} />);
    expect(screen.getByText('My Project')).toBeInTheDocument();
    expect(screen.getByText('A test project')).toBeInTheDocument();
  });

  it('should show loading skeleton', () => {
    render(<CollectionTable collections={[]} isLoading={true} onDelete={vi.fn()} />);
    const skeletons = screen.getAllByTestId('skeleton-row');
    expect(skeletons).toHaveLength(3);
  });

  it('should show empty state when no collections', () => {
    render(<CollectionTable collections={[]} isLoading={false} onDelete={vi.fn()} />);
    expect(screen.getByText('No collections found')).toBeInTheDocument();
  });

  it('should call onDelete when delete button clicked', async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn();
    render(<CollectionTable collections={mockCollections} isLoading={false} onDelete={onDelete} />);
    await user.click(screen.getByLabelText('Delete collection'));
    expect(onDelete).toHaveBeenCalledWith('1');
  });
});
