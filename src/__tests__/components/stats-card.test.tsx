import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { StatsCard } from '@/components/stats-card';

describe('StatsCard', () => {
  it('should render label and value', () => {
    render(<StatsCard label="Total Files" value="1,234" />);
    expect(screen.getByText('Total Files')).toBeInTheDocument();
    expect(screen.getByText('1,234')).toBeInTheDocument();
  });

  it('should render with a status variant', () => {
    render(<StatsCard label="Status" value="Indexing" variant="warning" />);
    const card = screen.getByTestId('stats-card');
    expect(card).toBeInTheDocument();
  });
});
