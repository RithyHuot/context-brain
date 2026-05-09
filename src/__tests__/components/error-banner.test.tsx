import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ErrorBanner } from '@/components/error-banner';

describe('ErrorBanner', () => {
  it('should render title and message', () => {
    render(<ErrorBanner title="Error" message="Something went wrong" variant="error" />);
    expect(screen.getByText('Error')).toBeInTheDocument();
    expect(screen.getByText('Something went wrong')).toBeInTheDocument();
  });

  it('should render warning variant', () => {
    render(<ErrorBanner title="Warning" message="Degraded" variant="warning" />);
    const banner = screen.getByRole('alert');
    expect(banner).toHaveClass('border-warning/30');
  });
});
