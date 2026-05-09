import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReindexConfirmDialog } from '@/components/reindex-confirm-dialog';

describe('ReindexConfirmDialog', () => {
  it('should not render when closed', () => {
    render(<ReindexConfirmDialog isOpen={false} onConfirm={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.queryByText('Re-index Required')).not.toBeInTheDocument();
  });
  it('should render when open', () => {
    render(<ReindexConfirmDialog isOpen={true} onConfirm={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByText('Re-index Required')).toBeInTheDocument();
  });
  it('should call onConfirm when confirmed', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(<ReindexConfirmDialog isOpen={true} onConfirm={onConfirm} onCancel={vi.fn()} />);
    await user.click(screen.getByText('Continue'));
    expect(onConfirm).toHaveBeenCalled();
  });
  it('should call onCancel when cancelled', async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(<ReindexConfirmDialog isOpen={true} onConfirm={vi.fn()} onCancel={onCancel} />);
    await user.click(screen.getByText('Cancel'));
    expect(onCancel).toHaveBeenCalled();
  });
});
