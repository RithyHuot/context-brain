'use client';
import { useRouter } from 'next/navigation';
import { useCreateCollection } from '@/hooks/use-collections';
import { CollectionForm } from '@/components/collection-form';
import { ErrorBanner } from '@/components/error-banner';

export default function NewCollectionPage() {
  const router = useRouter();
  const createCollection = useCreateCollection();

  return (
    <div className="flex-1 overflow-auto p-6">
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-text-primary">New Collection</h1>
        <p className="mt-1 text-sm text-text-secondary">Create a new knowledge base collection</p>
      </div>
      {createCollection.isError && (
        <ErrorBanner title="Failed to create collection" message={createCollection.error instanceof Error ? createCollection.error.message : 'Unknown error'} variant="error" />
      )}
      <div className="rounded-lg border border-border bg-surface p-6 shadow-sm">
        <CollectionForm
          onSubmit={(values) => { createCollection.mutate(values, { onSuccess: (data) => { router.push(`/collections/${data.id}`); } }); }}
          isSubmitting={createCollection.isPending}
        />
      </div>
    </div>
    </div>
  );
}
