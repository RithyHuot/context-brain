'use client';

import { useEffect, useRef } from 'react';

interface ReindexConfirmDialogProps {
  isOpen: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ReindexConfirmDialog({ isOpen, onConfirm, onCancel }: ReindexConfirmDialogProps) {
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    panelRef.current?.querySelector('button')?.focus();
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onCancel]);

  if (!isOpen) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="absolute inset-0 bg-black/50" onClick={onCancel} />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="reindex-dialog-title"
        className="relative w-full max-w-md rounded-xl border border-border bg-surface p-6 shadow-xl"
      >
        <h2 id="reindex-dialog-title" className="text-lg font-semibold text-text-primary">Re-index Required</h2>
        <p className="mt-2 text-sm text-text-secondary">This will re-index all documents in this collection. Existing search results will be unavailable until re-indexing completes. Continue?</p>
        <div className="mt-6 flex justify-end gap-3">
          <button onClick={onCancel} className="rounded-lg border border-border px-4 py-2 text-sm font-medium text-text-secondary hover:bg-surface-tertiary">Cancel</button>
          <button onClick={onConfirm} className="rounded-lg bg-warning px-4 py-2 text-sm font-medium text-white hover:bg-warning/90">Continue</button>
        </div>
      </div>
    </div>
  );
}
