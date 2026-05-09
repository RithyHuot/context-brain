'use client';
import { useState } from 'react';
import { classNames } from '@/lib/utils';

/**
 * Rendering surface for a single streaming tool call (MCP tool invoked by
 * Claude during an Ask AI / Chat turn).
 *
 * Collapsed state: single-line chip with the stripped tool name, a
 * one-line input summary, and a status dot (pending pulsing / resolved
 * green / error red). Click anywhere on the chip to expand.
 *
 * Expanded state: reveals the full input JSON and the tool result string.
 * Long results are scrollable inside a max-height container so one runaway
 * result doesn't push the rest of the transcript off screen.
 *
 * The `mcp__context-brain__` prefix is stripped for display — our sandbox
 * guarantees every tool name starts with it, so showing it inflates the
 * chip for zero information.
 */

export interface ToolCallChipProps {
  name: string;
  input: unknown;
  status: 'pending' | 'resolved' | 'error';
  result?: string;
}

const TOOL_PREFIX = 'mcp__context-brain__';

function displayName(name: string): string {
  return name.startsWith(TOOL_PREFIX) ? name.slice(TOOL_PREFIX.length) : name;
}

/**
 * One-line summary of the tool input. Picks the first string value with
 * a reasonable length — good enough for common cases (symbolName, path,
 * file, symbol, query) without hand-rolling per-tool renderers.
 */
function inputSummary(input: unknown): string {
  if (!input || typeof input !== 'object') return '';
  const obj = input as Record<string, unknown>;
  // Prefer these keys in order; fall back to first string value.
  const priority = ['symbolName', 'symbol', 'path', 'file', 'query'];
  for (const key of priority) {
    const v = obj[key];
    if (typeof v === 'string' && v.length > 0) return v;
  }
  for (const v of Object.values(obj)) {
    if (typeof v === 'string' && v.length > 0) return v;
    if (typeof v === 'number') return String(v);
  }
  return '';
}

export function ToolCallChip({ name, input, status, result }: ToolCallChipProps) {
  const [open, setOpen] = useState(false);
  const label = displayName(name);
  const summary = inputSummary(input);

  const statusDot = (
    <span
      data-testid="tool-call-status"
      aria-label={`status: ${status}`}
      className={classNames(
        'inline-block h-2 w-2 shrink-0 rounded-full',
        status === 'pending' && 'bg-brain-400 animate-pulse',
        status === 'resolved' && 'bg-success',
        status === 'error' && 'bg-error',
      )}
    />
  );

  return (
    <div className="my-2">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={classNames(
          'group flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-colors',
          'border-border bg-surface-secondary hover:border-brain-500/40',
        )}
      >
        {statusDot}
        <span className="font-mono font-medium text-text-primary">{label}</span>
        {summary && (
          <span className="truncate font-mono text-text-muted" title={summary}>
            {summary}
          </span>
        )}
        <span className="ml-auto shrink-0 text-text-muted group-hover:text-text-secondary">
          {open ? '–' : '+'}
        </span>
      </button>
      {open && (
        <div className="mt-1 space-y-1 rounded-lg border border-border bg-surface p-3 text-xs">
          <p className="text-text-muted">Input</p>
          <pre className="overflow-x-auto whitespace-pre-wrap break-words font-mono text-text-primary">
            {JSON.stringify(input, null, 2)}
          </pre>
          {result !== undefined && (
            <>
              <p className="mt-2 text-text-muted">Result</p>
              <pre
                className={classNames(
                  'max-h-60 overflow-auto whitespace-pre-wrap break-words font-mono',
                  status === 'error' ? 'text-error' : 'text-text-primary',
                )}
              >
                {result}
              </pre>
            </>
          )}
        </div>
      )}
    </div>
  );
}
