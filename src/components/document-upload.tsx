'use client';
import { useState, useRef, useCallback } from 'react';
import { classNames } from '@/lib/utils';

interface DocumentUploadProps {
  onUpload: (file: File) => void;
  isUploading: boolean;
}

export function DocumentUpload({ onUpload, isUploading }: DocumentUploadProps) {
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFiles = useCallback((files: FileList) => {
    for (const file of Array.from(files)) { onUpload(file); }
  }, [onUpload]);

  function handleDrop(e: React.DragEvent) { e.preventDefault(); setIsDragging(false); if (e.dataTransfer.files.length > 0) handleFiles(e.dataTransfer.files); }
  function handleDragOver(e: React.DragEvent) { e.preventDefault(); setIsDragging(true); }
  function handleDragLeave(e: React.DragEvent) { e.preventDefault(); setIsDragging(false); }
  function handleChange(e: React.ChangeEvent<HTMLInputElement>) { if (e.target.files && e.target.files.length > 0) { handleFiles(e.target.files); e.target.value = ''; } }

  return (
    <div role="region" aria-label="File upload area" onDrop={handleDrop} onDragOver={handleDragOver} onDragLeave={handleDragLeave}
      className={classNames('rounded-lg border-2 border-dashed p-8 text-center transition-colors', isDragging ? 'border-brain-400 bg-brain-500/5' : 'border-border-strong hover:border-brain-500', isUploading && 'pointer-events-none opacity-50')}>
      <label htmlFor="file-upload-input" className="sr-only">Upload files</label>
      <input id="file-upload-input" ref={fileInputRef} data-testid="file-input" type="file" multiple accept="text/*,application/pdf,application/json,application/xml,.md,.ts,.tsx,.js,.jsx,.py,.go,.rs,.java,.rb,.php,.c,.cpp,.h,.hpp,.cs,.swift,.kt" onChange={handleChange} className="hidden" />
      <svg className="mx-auto h-10 w-10 text-text-muted" fill="none" viewBox="0 0 24 24" strokeWidth="1.5" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5m-13.5-9L12 3m0 0 4.5 4.5M12 3v13.5" />
      </svg>
      {isUploading ? (
        <p className="mt-2 text-sm text-brain-400">Uploading...</p>
      ) : (
        <>
          <p className="mt-2 text-sm text-text-secondary">
            <button type="button" onClick={() => fileInputRef.current?.click()} className="font-medium text-brain-400 hover:text-brain-300 transition-colors">Choose files</button>
            {' '}or drag and drop
          </p>
          <p className="mt-1 text-xs text-text-muted">Code, Markdown, PDF, Text, JSON, XML (max 50 MB each)</p>
        </>
      )}
    </div>
  );
}
