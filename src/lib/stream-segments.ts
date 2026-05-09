import type { StreamSegment } from './types.js';

/**
 * Pure transformations for an ordered `StreamSegment[]` used by the chat /
 * Ask AI streaming hooks. Kept outside React so the reducer is unit-testable
 * and the hook stays thin.
 *
 * All helpers return NEW arrays — never mutate. React state setters compare
 * by reference, so mutating in place would drop renders.
 */

/**
 * Append a text chunk. If the last segment is a text segment, extend its
 * content; otherwise open a new text segment. Tool calls in between force
 * the split so ordering is preserved.
 */
export function appendTextChunk(segments: StreamSegment[], chunk: string): StreamSegment[] {
  if (!chunk) return segments;
  const last = segments[segments.length - 1];
  if (last && last.kind === 'text') {
    const updated: StreamSegment = { kind: 'text', content: last.content + chunk };
    return [...segments.slice(0, -1), updated];
  }
  return [...segments, { kind: 'text', content: chunk }];
}

/**
 * Open a new tool_call segment in `pending` state.
 */
export function openToolCall(
  segments: StreamSegment[],
  call: { id: string; name: string; input: unknown },
): StreamSegment[] {
  return [
    ...segments,
    {
      kind: 'tool_call',
      id: call.id,
      name: call.name,
      input: call.input,
      status: 'pending',
    },
  ];
}

/**
 * Resolve the matching tool_call by id with a result payload. Unknown IDs
 * are ignored — the result event arrived for a call we never opened, which
 * would only happen on buggy server output.
 */
export function resolveToolCall(
  segments: StreamSegment[],
  result: { id: string; content: string; isError: boolean },
): StreamSegment[] {
  let touched = false;
  const next = segments.map<StreamSegment>((s) => {
    if (s.kind === 'tool_call' && s.id === result.id) {
      touched = true;
      return {
        ...s,
        status: result.isError ? 'error' : 'resolved',
        result: result.content,
      };
    }
    return s;
  });
  return touched ? next : segments;
}

/** Concatenate all text segments — matches the legacy `streamingContent` shape. */
export function textOf(segments: StreamSegment[]): string {
  let out = '';
  for (const s of segments) {
    if (s.kind === 'text') out += s.content;
  }
  return out;
}
