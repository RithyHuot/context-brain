'use client';
import { useState, forwardRef, useImperativeHandle } from 'react';
import Link from 'next/link';
import { EMBEDDING_MODELS, CHUNKING_STRATEGIES } from '@/lib/constants';
import type { CreateCollectionPayload, ChunkingConfig } from '@/lib/types';

interface CollectionFormValues {
  name: string;
  description?: string;
  sourcePath?: string;
  chunkingConfig: Pick<ChunkingConfig, 'strategy' | 'maxChunkSize' | 'overlap' | 'summarizeChunks'>;
  embeddingModel: string;
}

interface CollectionFormProps {
  onSubmit: (values: CreateCollectionPayload) => void;
  isSubmitting: boolean;
  initialValues?: Partial<CollectionFormValues>;
  mode?: 'create' | 'edit';
  onEmbeddingModelChange?: (oldModel: string, newModel: string) => boolean;
  onChunkingStrategyChange?: (oldStrategy: string, newStrategy: string) => boolean;
}

export interface CollectionFormHandle {
  applyEmbeddingModel: (model: string) => void;
  applyChunkingStrategy: (strategy: ChunkingConfig['strategy']) => void;
}

export const CollectionForm = forwardRef<CollectionFormHandle, CollectionFormProps>(function CollectionForm({ onSubmit, isSubmitting, initialValues, mode = 'create', onEmbeddingModelChange, onChunkingStrategyChange }, ref) {
  const [name, setName] = useState(initialValues?.name ?? '');
  const [description, setDescription] = useState(initialValues?.description ?? '');
  const [sourcePath, setSourcePath] = useState(initialValues?.sourcePath ?? '');
  const [strategy, setStrategy] = useState<ChunkingConfig['strategy']>(initialValues?.chunkingConfig?.strategy ?? 'markdown');
  const [maxChunkSize, setMaxChunkSize] = useState(initialValues?.chunkingConfig?.maxChunkSize ?? 1500);
  const [overlap, setOverlap] = useState(initialValues?.chunkingConfig?.overlap ?? 200);
  const [summarizeChunks, setSummarizeChunks] = useState(initialValues?.chunkingConfig?.summarizeChunks ?? true);
  const [embeddingModel, setEmbeddingModel] = useState(initialValues?.embeddingModel ?? 'nomic-embed-text-v2-moe');
  const [errors, setErrors] = useState<Record<string, string>>({});

  useImperativeHandle(ref, () => ({
    applyEmbeddingModel: (model: string) => setEmbeddingModel(model),
    applyChunkingStrategy: (s: ChunkingConfig['strategy']) => setStrategy(s),
  }));

  function handleEmbeddingModelChange(newModel: string) {
    if (mode === 'edit' && onEmbeddingModelChange && initialValues?.embeddingModel) {
      const shouldProceed = onEmbeddingModelChange(initialValues.embeddingModel, newModel);
      if (!shouldProceed) return;
    }
    setEmbeddingModel(newModel);
  }

  function handleChunkingStrategyChange(newStrategy: ChunkingConfig['strategy']) {
    if (mode === 'edit' && onChunkingStrategyChange) {
      const shouldProceed = onChunkingStrategyChange(strategy, newStrategy);
      if (!shouldProceed) return;
    }
    setStrategy(newStrategy);
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const newErrors: Record<string, string> = {};
    if (!name.trim()) newErrors.name = 'Name is required';
    if (Object.keys(newErrors).length > 0) { setErrors(newErrors); return; }
    setErrors({});
    const selectedModel = EMBEDDING_MODELS.find((m) => m.value === embeddingModel);
    onSubmit({
      name: name.trim(),
      description: description.trim() || undefined,
      sourcePath: sourcePath.trim() || undefined,
      embeddingModel,
      embeddingDimensions: selectedModel?.dimensions,
      chunkingConfig: { strategy, maxChunkSize, overlap, summarizeChunks },
    });
  }

  const submitLabel = mode === 'create' ? (isSubmitting ? 'Creating...' : 'Create Collection') : (isSubmitting ? 'Saving...' : 'Save Changes');

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <div>
        <label htmlFor="name" className="block text-sm font-medium text-text-primary">Name</label>
        <input id="name" type="text" value={name} onChange={(e) => setName(e.target.value)} className="mt-1 block w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text-primary shadow-sm focus:border-brain-500 focus:outline-none focus:ring-1 focus:ring-brain-500" placeholder="My Codebase" />
        {errors.name && <p className="mt-1 text-sm text-error">{errors.name}</p>}
      </div>
      <div>
        <label htmlFor="description" className="block text-sm font-medium text-text-primary">Description</label>
        <textarea id="description" value={description} onChange={(e) => setDescription(e.target.value)} rows={2} className="mt-1 block w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text-primary shadow-sm focus:border-brain-500 focus:outline-none focus:ring-1 focus:ring-brain-500" placeholder="Optional description of this collection" />
      </div>
      <div>
        <label htmlFor="sourcePath" className="block text-sm font-medium text-text-primary">Source Path</label>
        <input id="sourcePath" type="text" value={sourcePath} onChange={(e) => setSourcePath(e.target.value)} className="mt-1 block w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text-primary shadow-sm focus:border-brain-500 focus:outline-none focus:ring-1 focus:ring-brain-500" placeholder="/workspace/my-repo" />
        <p className="mt-1 text-xs text-text-muted">Path to a local repository under /workspace. Leave empty for upload-only collections.</p>
      </div>
      <div>
        <label htmlFor="strategy" className="block text-sm font-medium text-text-primary">Chunking Strategy</label>
        <select id="strategy" value={strategy} onChange={(e) => handleChunkingStrategyChange(e.target.value as ChunkingConfig['strategy'])} className="mt-1 block w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text-primary shadow-sm focus:border-brain-500 focus:outline-none focus:ring-1 focus:ring-brain-500">
          {CHUNKING_STRATEGIES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
        </select>
      </div>
      <div className="flex items-center justify-between">
        <div>
          <label htmlFor="summarizeChunks" className="text-sm font-medium text-text-primary">Chunk Summarization</label>
          <p className="text-xs text-text-muted">Prepend LLM summaries to chunks before embedding. Improves retrieval quality but slows indexing.</p>
        </div>
        <button id="summarizeChunks" type="button" role="switch" aria-checked={summarizeChunks} onClick={() => setSummarizeChunks(!summarizeChunks)} className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-brain-500 focus:ring-offset-2 ${summarizeChunks ? 'bg-brain-600' : 'bg-border-strong'}`}>
          <span className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-text-primary shadow ring-0 transition duration-200 ease-in-out ${summarizeChunks ? 'translate-x-5' : 'translate-x-0'}`} />
        </button>
      </div>
      <div>
        <label htmlFor="embeddingModel" className="block text-sm font-medium text-text-primary">Embedding Model</label>
        <select id="embeddingModel" value={embeddingModel} onChange={(e) => handleEmbeddingModelChange(e.target.value)} className="mt-1 block w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text-primary shadow-sm focus:border-brain-500 focus:outline-none focus:ring-1 focus:ring-brain-500">
          {EMBEDDING_MODELS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
        </select>
        {mode === 'edit' && embeddingModel !== initialValues?.embeddingModel && (
          <p className="mt-1 text-sm text-warning">Changing the embedding model will trigger a full re-index of all documents.</p>
        )}
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div>
          <label htmlFor="maxChunkSize" className="block text-sm font-medium text-text-primary">Max Chunk Size</label>
          <input id="maxChunkSize" type="number" value={maxChunkSize} onChange={(e) => setMaxChunkSize(Number(e.target.value))} min={100} max={10000} className="mt-1 block w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text-primary shadow-sm focus:border-brain-500 focus:outline-none focus:ring-1 focus:ring-brain-500" />
          <p className="mt-1 text-xs text-text-muted">Characters (100-10,000)</p>
        </div>
        <div>
          <label htmlFor="overlap" className="block text-sm font-medium text-text-primary">Overlap</label>
          <input id="overlap" type="number" value={overlap} onChange={(e) => setOverlap(Number(e.target.value))} min={0} max={1000} className="mt-1 block w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text-primary shadow-sm focus:border-brain-500 focus:outline-none focus:ring-1 focus:ring-brain-500" />
          <p className="mt-1 text-xs text-text-muted">Characters (0-1,000)</p>
        </div>
      </div>
      <div className="flex justify-end gap-3 pt-4 border-t border-border">
        <Link href="/collections" className="rounded-lg border border-border px-4 py-2 text-sm font-medium text-text-secondary hover:bg-surface-tertiary">Cancel</Link>
        <button type="submit" disabled={isSubmitting} className="rounded-lg bg-brain-600 px-4 py-2 text-sm font-medium text-white hover:bg-brain-500 disabled:opacity-50 transition-colors">{submitLabel}</button>
      </div>
    </form>
  );
});
