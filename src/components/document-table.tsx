import Link from 'next/link';
import type { Document } from '@/lib/types';
import { DOCUMENT_STATUSES } from '@/lib/constants';
import { formatRelativeTime, classNames } from '@/lib/utils';

interface DocumentTableProps {
  documents: Document[];
  onDelete: (id: string) => void;
  isLoading?: boolean;
}

export function DocumentTable({ documents, onDelete, isLoading }: DocumentTableProps) {
  if (isLoading) {
    return <div className="space-y-2">{[1,2,3,4,5].map((i) => <div key={i} className="h-12 animate-pulse rounded bg-surface-tertiary" />)}</div>;
  }
  if (documents.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-border-strong p-8 text-center">
        <p className="text-text-secondary">No documents in this collection</p>
        <p className="mt-1 text-sm text-text-muted">Upload files or trigger indexing to populate</p>
      </div>
    );
  }
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-surface shadow-sm">
      <table className="min-w-full divide-y divide-border">
        <thead className="bg-surface-secondary">
          <tr>
            <th className="px-6 py-3 text-left text-xs font-medium uppercase tracking-wider text-text-muted">Name</th>
            <th className="px-6 py-3 text-left text-xs font-medium uppercase tracking-wider text-text-muted">Type</th>
            <th className="px-6 py-3 text-left text-xs font-medium uppercase tracking-wider text-text-muted">Status</th>
            <th className="px-6 py-3 text-left text-xs font-medium uppercase tracking-wider text-text-muted">Updated</th>
            <th className="px-6 py-3 text-right text-xs font-medium uppercase tracking-wider text-text-muted">Actions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {documents.map((doc) => {
            const statusInfo = DOCUMENT_STATUSES[doc.status] ?? { label: doc.status, color: 'text-text-muted' };
            return (
              <tr key={doc.id} className="hover:bg-surface-secondary transition-colors">
                <td className="px-6 py-4">
                  <Link
                    href={`/collections/${doc.collectionId}/documents/${doc.id}`}
                    className="text-sm font-medium text-text-primary hover:text-brain-400 transition-colors"
                  >
                    {doc.name}
                  </Link>
                  {doc.status === 'error' && doc.errorMessage && <p className="mt-0.5 text-xs text-error">{doc.errorMessage}</p>}
                </td>
                <td className="px-6 py-3 text-sm text-text-secondary">{doc.documentType}</td>
                <td className="px-6 py-4"><span className={classNames('text-sm font-medium', statusInfo.color)}>{statusInfo.label}</span></td>
                <td className="px-6 py-3 text-sm text-text-muted">{formatRelativeTime(doc.updatedAt)}</td>
                <td className="px-6 py-3 text-right">
                  <button onClick={() => onDelete(doc.id)} aria-label="Delete document" className="rounded-md px-2.5 py-1.5 text-sm text-error hover:bg-error/5">Delete</button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
