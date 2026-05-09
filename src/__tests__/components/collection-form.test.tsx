import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CollectionForm } from '@/components/collection-form';

describe('CollectionForm', () => {
  it('should render all form fields', () => {
    render(<CollectionForm onSubmit={vi.fn()} isSubmitting={false} />);
    expect(screen.getByLabelText('Name')).toBeInTheDocument();
    expect(screen.getByLabelText('Description')).toBeInTheDocument();
    expect(screen.getByLabelText('Source Path')).toBeInTheDocument();
    expect(screen.getByLabelText('Chunking Strategy')).toBeInTheDocument();
    expect(screen.getByLabelText('Embedding Model')).toBeInTheDocument();
    expect(screen.getByLabelText('Max Chunk Size')).toBeInTheDocument();
    expect(screen.getByLabelText('Overlap')).toBeInTheDocument();
  });

  it('should submit form with valid data', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<CollectionForm onSubmit={onSubmit} isSubmitting={false} />);
    await user.type(screen.getByLabelText('Name'), 'My Collection');
    await user.click(screen.getByRole('button', { name: /create/i }));
    await waitFor(() => { expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ name: 'My Collection' })); });
  });

  it('should show validation error when name is empty', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<CollectionForm onSubmit={onSubmit} isSubmitting={false} />);
    await user.click(screen.getByRole('button', { name: /create/i }));
    expect(screen.getByText('Name is required')).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('should pre-fill form values in edit mode', () => {
    const initialValues = {
      name: 'Existing', description: 'A collection', sourcePath: '/workspace/repo',
      chunkingConfig: { strategy: 'code' as const, maxChunkSize: 2000, overlap: 300, summarizeChunks: true },
      embeddingModel: 'nomic-embed-text-v2-moe',
    };
    render(<CollectionForm onSubmit={vi.fn()} isSubmitting={false} initialValues={initialValues} mode="edit" />);
    expect(screen.getByLabelText('Name')).toHaveValue('Existing');
    expect(screen.getByLabelText('Description')).toHaveValue('A collection');
    expect(screen.getByLabelText('Max Chunk Size')).toHaveValue(2000);
  });

  it('should disable submit button while submitting', () => {
    render(<CollectionForm onSubmit={vi.fn()} isSubmitting={true} />);
    expect(screen.getByRole('button', { name: /creating/i })).toBeDisabled();
  });
});
