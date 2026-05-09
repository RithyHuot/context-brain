import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Sidebar } from '@/components/sidebar';

vi.mock('next/navigation', () => ({ usePathname: () => '/' }));

describe('Sidebar', () => {
  it('should render navigation links', () => {
    render(<Sidebar />);
    expect(screen.getByText('Dashboard')).toBeInTheDocument();
    expect(screen.getByText('Collections')).toBeInTheDocument();
    expect(screen.getByText('Chat')).toBeInTheDocument();
  });

  it('should highlight the active link', () => {
    render(<Sidebar />);
    const dashboardLink = screen.getByText('Dashboard').closest('a');
    expect(dashboardLink).toHaveClass('bg-brain-500/10');
  });

  it('should display the app name', () => {
    render(<Sidebar />);
    expect(screen.getByText('Context Brain')).toBeInTheDocument();
  });
});
