'use client';
import { useState, useRef, useEffect } from 'react';
import type { RetrievalSettings } from '@/hooks/use-retrieval-settings';

type Surface = 'chat' | 'answer';

interface ChatSettingsProps {
  settings: RetrievalSettings;
  onPatch: (patch: Partial<RetrievalSettings>) => void;
  onReset: () => void;
  surface: Surface;
}

interface ToggleSpec {
  key: keyof Pick<RetrievalSettings, 'hydeEnabled' | 'mmrEnabled' | 'queryExpansionEnabled' | 'bypassCache'>;
  label: string;
  help: string;
  chatOnly?: boolean;
}

const TOGGLES: ToggleSpec[] = [
  {
    key: 'hydeEnabled',
    label: 'Hypothetical answer expansion (HyDE)',
    help: 'Asks a small model to draft a hypothetical answer first, then searches using that. Can improve results on vague questions. Adds ~1–3s latency.',
  },
  {
    key: 'mmrEnabled',
    label: 'Diversify results (MMR)',
    help: "Trades some relevance for variety so you don't see near-duplicates of the same chunk.",
  },
  {
    key: 'queryExpansionEnabled',
    label: 'Rewrite follow-ups with history',
    help: "On turn 2+, rewrites your message into a standalone query using the last few turns. Helps short follow-ups like \"and what about tests?\".",
    chatOnly: true,
  },
  {
    key: 'bypassCache',
    label: 'Skip cache (fresh results)',
    help: 'Forces a fresh retrieval instead of reusing cached results. Mostly useful when debugging.',
  },
];

export function ChatSettings({ settings, onPatch, onReset, surface }: ChatSettingsProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setOpen(false);
        // Restore focus to the trigger (WCAG 2.4.3) so keyboard users don't
        // land on document.body after dismissing the panel.
        triggerRef.current?.focus();
      }
    }
    function handleMouseDown(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handleMouseDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handleMouseDown);
    };
  }, [open]);

  const visibleToggles = TOGGLES.filter((t) => !t.chatOnly || surface === 'chat');

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        onClick={() => setOpen((p) => !p)}
        className="px-3 py-1.5 text-xs text-text-secondary border border-border rounded-lg hover:border-brain-300 transition-colors"
        aria-label="Settings"
        aria-expanded={open}
        aria-controls="cb-settings-panel"
      >
        Settings
      </button>
      {open && (
        <div
          id="cb-settings-panel"
          className="absolute right-0 top-8 z-50 w-80 bg-surface-secondary border border-border rounded-xl shadow-xl shadow-black/40 p-4 space-y-4"
        >
          <section>
            <h4 className="text-xs font-semibold text-text-secondary uppercase tracking-wide mb-2">Results</h4>
            <label htmlFor="cb-topK" className="block text-xs font-medium text-text-secondary mb-1">
              Top K
            </label>
            <input
              id="cb-topK"
              type="number"
              min={1}
              max={50}
              value={settings.topK}
              onChange={(e) => {
                const n = Number(e.target.value);
                if (e.target.value !== '' && Number.isFinite(n)) {
                  onPatch({ topK: Math.max(1, Math.min(50, Math.trunc(n))) });
                }
              }}
              className="w-full px-2 py-1 text-sm border border-border rounded-lg focus:outline-none focus:ring-1 focus:ring-brain-500"
            />
            <p className="text-xs text-text-muted mt-1">Number of chunks to retrieve (1–50)</p>
          </section>

          <section>
            <h4 className="text-xs font-semibold text-text-secondary uppercase tracking-wide mb-2">Retrieval</h4>
            <div className="space-y-3">
              {visibleToggles.map((t) => {
                const helpId = `cb-${t.key}-help`;
                return (
                  <div key={t.key}>
                    <label className="flex items-start gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={settings[t.key]}
                        onChange={(e) => onPatch({ [t.key]: e.target.checked } as Partial<RetrievalSettings>)}
                        aria-describedby={helpId}
                        className="mt-0.5 accent-brain-500"
                      />
                      <span className="text-sm text-text-primary">{t.label}</span>
                    </label>
                    <p id={helpId} className="ml-6 text-xs text-text-muted mt-0.5">
                      {t.help}
                    </p>
                  </div>
                );
              })}
            </div>
          </section>

          <div className="flex justify-end pt-1">
            <button
              type="button"
              onClick={onReset}
              className="text-xs text-text-muted hover:text-text-secondary underline-offset-2 hover:underline transition-colors"
            >
              Reset defaults
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
