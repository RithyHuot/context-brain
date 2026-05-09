import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SearchBar } from '@/components/search-bar';

describe('SearchBar', () => {
  it('should render an input and submit button', () => {
    render(<SearchBar onSearch={vi.fn()} isSearching={false} />);
    expect(screen.getByPlaceholderText(/search/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /search/i })).toBeInTheDocument();
  });

  it('should call onSearch on form submit', async () => {
    const user = userEvent.setup();
    const onSearch = vi.fn();
    render(<SearchBar onSearch={onSearch} isSearching={false} />);
    await user.type(screen.getByPlaceholderText(/search/i), 'authentication flow');
    await user.click(screen.getByRole('button', { name: /search/i }));
    expect(onSearch).toHaveBeenCalledWith('authentication flow');
  });

  it('should disable during search', () => {
    render(<SearchBar onSearch={vi.fn()} isSearching={true} />);
    expect(screen.getByRole('button', { name: /searching/i })).toBeDisabled();
  });
});
