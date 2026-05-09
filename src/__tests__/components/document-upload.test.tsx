import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DocumentUpload } from '@/components/document-upload';

describe('DocumentUpload', () => {
  it('should render the drop zone', () => {
    render(<DocumentUpload onUpload={vi.fn()} isUploading={false} />);
    expect(screen.getByText(/drag and drop/i)).toBeInTheDocument();
  });

  it('should call onUpload when files are selected', async () => {
    const user = userEvent.setup();
    const onUpload = vi.fn();
    render(<DocumentUpload onUpload={onUpload} isUploading={false} />);
    const file = new File(['hello'], 'test.md', { type: 'text/markdown' });
    const input = screen.getByTestId('file-input');
    await user.upload(input, file);
    expect(onUpload).toHaveBeenCalledWith(file);
  });

  it('should show uploading state', () => {
    render(<DocumentUpload onUpload={vi.fn()} isUploading={true} />);
    expect(screen.getByText(/uploading/i)).toBeInTheDocument();
  });
});
