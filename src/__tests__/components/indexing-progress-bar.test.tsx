import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { IndexingProgressBar } from '@/components/indexing-progress-bar';

describe('IndexingProgressBar', () => {
  it('should show idle state', () => {
    render(<IndexingProgressBar status="idle" filesProcessed={0} totalFiles={0} />);
    expect(screen.getByText('Ready to index')).toBeInTheDocument();
  });

  it('should show processing progress', () => {
    render(<IndexingProgressBar status="processing" filesProcessed={50} totalFiles={100} />);
    expect(screen.getByText('50 / 100 files')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50');
  });

  it('should show completed state', () => {
    render(<IndexingProgressBar status="completed" filesProcessed={100} totalFiles={100} />);
    expect(screen.getByText('Indexing complete')).toBeInTheDocument();
  });

  it('should show failed state', () => {
    render(<IndexingProgressBar status="failed" filesProcessed={30} totalFiles={100} />);
    expect(screen.getByText('Indexing failed')).toBeInTheDocument();
  });
});
