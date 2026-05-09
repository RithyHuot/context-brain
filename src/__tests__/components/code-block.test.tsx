import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CodeBlock } from '@/components/code-block';

describe('CodeBlock', () => {
  it('should render code content', () => {
    render(<CodeBlock code="const x = 1;" language="typescript" />);
    const pre = document.querySelector('pre');
    expect(pre?.textContent).toContain('const x = 1;');
  });

  it('should display file path when provided', () => {
    render(<CodeBlock code="print('hello')" language="python" filePath="src/main.py" />);
    expect(screen.getByText('src/main.py')).toBeInTheDocument();
  });

  it('should display rank badge when provided', () => {
    render(<CodeBlock code="x" language="text" rank={3} />);
    expect(screen.getByText('#3')).toBeInTheDocument();
  });
});
