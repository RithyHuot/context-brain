import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ChatSettings } from '../../components/chat-settings';
import { DEFAULT_RETRIEVAL_SETTINGS } from '../../hooks/use-retrieval-settings';

function renderOpen(overrides: Partial<React.ComponentProps<typeof ChatSettings>> = {}) {
  const onPatch = vi.fn();
  const onReset = vi.fn();
  render(
    <ChatSettings
      settings={DEFAULT_RETRIEVAL_SETTINGS}
      onPatch={onPatch}
      onReset={onReset}
      surface="chat"
      {...overrides}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: /settings/i }));
  return { onPatch, onReset };
}

describe('ChatSettings', () => {
  it('renders all five controls when surface="chat"', () => {
    renderOpen();
    expect(screen.getByLabelText(/top k/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/hypothetical answer expansion/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/diversify results/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/rewrite follow-ups/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/skip cache/i)).toBeInTheDocument();
  });

  it('hides queryExpansionEnabled when surface="answer"', () => {
    renderOpen({ surface: 'answer' });
    expect(screen.queryByLabelText(/rewrite follow-ups/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/hypothetical answer expansion/i)).toBeInTheDocument();
  });

  it('toggling HyDE calls onPatch with { hydeEnabled: true }', () => {
    const { onPatch } = renderOpen();
    fireEvent.click(screen.getByLabelText(/hypothetical answer expansion/i));
    expect(onPatch).toHaveBeenCalledWith({ hydeEnabled: true });
  });

  it('changing topK calls onPatch with a numeric value', () => {
    const { onPatch } = renderOpen();
    fireEvent.change(screen.getByLabelText(/top k/i), { target: { value: '25' } });
    expect(onPatch).toHaveBeenCalledWith({ topK: 25 });
  });

  it('does not call onPatch when topK input is cleared (NaN guard)', () => {
    const { onPatch } = renderOpen();
    fireEvent.change(screen.getByLabelText(/top k/i), { target: { value: '' } });
    expect(onPatch).not.toHaveBeenCalled();
  });

  it('clamps topK outside [1, 50] to the nearest bound', () => {
    const { onPatch } = renderOpen();
    fireEvent.change(screen.getByLabelText(/top k/i), { target: { value: '999' } });
    expect(onPatch).toHaveBeenCalledWith({ topK: 50 });
    onPatch.mockClear();
    fireEvent.change(screen.getByLabelText(/top k/i), { target: { value: '-5' } });
    expect(onPatch).toHaveBeenCalledWith({ topK: 1 });
  });

  it('each checkbox has help text associated via aria-describedby', () => {
    renderOpen();
    const hyde = screen.getByLabelText(/hypothetical answer expansion/i);
    const describedBy = hyde.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    const help = document.getElementById(describedBy!);
    expect(help?.textContent).toMatch(/hypothetical answer/i);
  });

  it('Reset defaults button calls onReset', () => {
    const { onReset } = renderOpen();
    fireEvent.click(screen.getByRole('button', { name: /reset defaults/i }));
    expect(onReset).toHaveBeenCalledTimes(1);
  });
});
