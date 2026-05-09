import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { HealthStatus } from '@/components/health-status';
import * as useHealth from '@/hooks/use-health';
import type { ReadinessCheck } from '@/lib/types';
import type { UseQueryResult } from '@tanstack/react-query';

function wrapper({ children }: { children: React.ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

/** Minimal UseQueryResult<ReadinessCheck, Error> stub for the component's needs. */
function mockHealthReady(data: ReadinessCheck | undefined, opts?: { isLoading?: boolean; isError?: boolean }) {
  return {
    data,
    isLoading: opts?.isLoading ?? false,
    isError: opts?.isError ?? false,
  } as unknown as UseQueryResult<ReadinessCheck, Error>;
}

describe('HealthStatus', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('renders a status indicator', () => {
    render(<HealthStatus />, { wrapper });
    expect(screen.getByTestId('health-status')).toBeInTheDocument();
  });

  it('shows "Using: Claude" when claude is resolved', () => {
    vi.spyOn(useHealth, 'useHealthReady').mockReturnValue(
      mockHealthReady({
        status: 'ready',
        checks: {
          postgres: 'ok',
          redis: 'ok',
          ollama: 'ok',
          providers: { claude: 'resolved', ollama: 'resolved', gemini: 'missing' },
        },
      }),
    );
    render(<HealthStatus />, { wrapper });
    expect(screen.getByTestId('health-status-provider')).toHaveTextContent('Using: Claude');
  });

  it('shows Ollama fallback label when claude is missing but ollama resolved', () => {
    vi.spyOn(useHealth, 'useHealthReady').mockReturnValue(
      mockHealthReady({
        status: 'ready',
        checks: {
          postgres: 'ok',
          redis: 'ok',
          ollama: 'ok',
          providers: { claude: 'missing', ollama: 'resolved', gemini: 'missing' },
        },
      }),
    );
    render(<HealthStatus />, { wrapper });
    expect(screen.getByTestId('health-status-provider')).toHaveTextContent(
      'Using: Ollama (Claude not installed)',
    );
  });

  it('omits the provider badge when providers field is not in the response (backwards compat)', () => {
    vi.spyOn(useHealth, 'useHealthReady').mockReturnValue(
      mockHealthReady({
        status: 'ready',
        checks: { postgres: 'ok', redis: 'ok', ollama: 'ok' },
      }),
    );
    render(<HealthStatus />, { wrapper });
    expect(screen.queryByTestId('health-status-provider')).not.toBeInTheDocument();
  });
});
