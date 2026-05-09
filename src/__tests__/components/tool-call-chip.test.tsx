import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ToolCallChip } from '@/components/tool-call-chip';

describe('ToolCallChip', () => {
  it('strips the mcp__context-brain__ prefix from the display name', () => {
    render(
      <ToolCallChip
        name="mcp__context-brain__find_symbol"
        input={{ symbolName: 'spawnCli' }}
        status="pending"
      />,
    );
    expect(screen.getByText('find_symbol')).toBeInTheDocument();
    expect(screen.queryByText('mcp__context-brain__find_symbol')).not.toBeInTheDocument();
  });

  it('shows a one-line input summary using a priority key when available', () => {
    render(
      <ToolCallChip
        name="mcp__context-brain__find_symbol"
        input={{ symbolName: 'spawnCli', extra: 42 }}
        status="pending"
      />,
    );
    expect(screen.getByText('spawnCli')).toBeInTheDocument();
  });

  it('renders a pending status dot by default and does not show input/result until expanded', () => {
    render(<ToolCallChip name="find_symbol" input={{ symbolName: 'x' }} status="pending" />);
    expect(screen.getByTestId('tool-call-status')).toHaveAttribute('aria-label', 'status: pending');
    expect(screen.queryByText('Input')).not.toBeInTheDocument();
  });

  it('expands on click to reveal input JSON and result', () => {
    render(
      <ToolCallChip
        name="mcp__context-brain__find_symbol"
        input={{ symbolName: 'spawnCli' }}
        status="resolved"
        result='[{"file":"src/chat/cli-spawner.ts"}]'
      />,
    );

    // Toggle button is the chip itself — it's the only button in this component.
    const toggle = screen.getByRole('button');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Input')).toBeInTheDocument();
    expect(screen.getByText('Result')).toBeInTheDocument();
    expect(screen.getByText(/"symbolName": "spawnCli"/)).toBeInTheDocument();
    expect(screen.getByText(/src\/chat\/cli-spawner\.ts/)).toBeInTheDocument();
  });

  it('flags error status distinctly', () => {
    render(
      <ToolCallChip
        name="mcp__context-brain__find_symbol"
        input={{ symbolName: 'x' }}
        status="error"
        result="path traversal detected"
      />,
    );
    expect(screen.getByTestId('tool-call-status')).toHaveAttribute('aria-label', 'status: error');
  });
});
