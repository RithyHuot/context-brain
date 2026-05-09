import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { Pagination } from '@/components/pagination';

describe('Pagination', () => {
  it('renders nothing when total <= limit', () => {
    const { container } = render(
      <Pagination total={5} limit={10} offset={0} onPageChange={vi.fn()} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('shows correct page info', () => {
    render(<Pagination total={50} limit={10} offset={10} onPageChange={vi.fn()} />);
    expect(screen.getByText(/page 2 of 5/i)).toBeTruthy();
  });

  it('disables Previous on first page', () => {
    render(<Pagination total={30} limit={10} offset={0} onPageChange={vi.fn()} />);
    expect(screen.getByRole('button', { name: /previous/i })).toBeDisabled();
  });

  it('disables Next on last page', () => {
    render(<Pagination total={30} limit={10} offset={20} onPageChange={vi.fn()} />);
    expect(screen.getByRole('button', { name: /next/i })).toBeDisabled();
  });

  it('calls onPageChange with correct offset when Next is clicked', () => {
    const onChange = vi.fn();
    render(<Pagination total={30} limit={10} offset={0} onPageChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: /next/i }));
    expect(onChange).toHaveBeenCalledWith(10);
  });

  it('calls onPageChange with correct offset when Previous is clicked', () => {
    const onChange = vi.fn();
    render(<Pagination total={30} limit={10} offset={10} onPageChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: /previous/i }));
    expect(onChange).toHaveBeenCalledWith(0);
  });
});
