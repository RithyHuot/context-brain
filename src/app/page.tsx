'use client';

import { useState } from 'react';
import { useCollections } from '@/hooks/use-collections';
import { useHealthReady } from '@/hooks/use-health';
import { StatsCard } from '@/components/stats-card';
import { CollectionTable } from '@/components/collection-table';
import { ErrorBanner } from '@/components/error-banner';
import { Pagination } from '@/components/pagination';
import Link from 'next/link';

const COLLECTIONS_PAGE_SIZE = 20;

export default function DashboardPage() {
  const [collectionsOffset, setCollectionsOffset] = useState(0);
  const { data: collections, isLoading, isError, error } = useCollections(COLLECTIONS_PAGE_SIZE, collectionsOffset);
  const { data: health } = useHealthReady();

  const totalCollections = collections?.total ?? 0;
  const ollamaDown = health?.checks?.ollama === 'unavailable';

  return (
    <div className="flex-1 overflow-auto p-6">
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-text-primary">Knowledge Dashboard</h1>
        <p className="mt-1 text-sm text-text-secondary">Overview of your indexed knowledge bases</p>
      </div>

      {ollamaDown && (
        <ErrorBanner
          title="Ollama is unavailable"
          message="Embedding generation and summarization require Ollama. Install and start Ollama to enable full functionality."
          variant="warning"
        />
      )}

      {isError && (
        <ErrorBanner
          title="Failed to load dashboard"
          message={error instanceof Error ? error.message : 'Unknown error'}
          variant="error"
        />
      )}

      <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
        <StatsCard label="Collections" value={isLoading ? '...' : totalCollections} subtitle="Knowledge bases" />
        <StatsCard
          label="System Status"
          value={health?.status === 'ready' ? 'Healthy' : health?.status === 'degraded' ? 'Degraded' : health?.status === 'not_ready' ? 'Not Ready' : '...'}
          variant={health?.status === 'ready' ? 'success' : health?.status === 'not_ready' ? 'error' : health?.status === 'degraded' ? 'warning' : 'default'}
          compact
        />
        <StatsCard
          label="PostgreSQL"
          value={health?.checks?.postgres === 'ok' ? 'Connected' : 'Unavailable'}
          variant={health?.checks?.postgres === 'ok' ? 'success' : 'error'}
          compact
        />
        <StatsCard
          label="Ollama"
          value={health?.checks?.ollama === 'ok' ? 'Connected' : 'Unavailable'}
          variant={health?.checks?.ollama === 'ok' ? 'success' : 'warning'}
          compact
        />
      </div>

      <div>
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-text-primary">Collections</h2>
          <Link href="/collections/new" className="rounded-lg bg-brain-600 px-4 py-2 text-sm font-medium text-white hover:bg-brain-500 transition-colors">
            New Collection
          </Link>
        </div>

        <div className="mt-4">
          <CollectionTable collections={collections?.data ?? []} isLoading={isLoading} />
        </div>

        <div className="mt-4">
          <Pagination
            total={totalCollections}
            limit={COLLECTIONS_PAGE_SIZE}
            offset={collectionsOffset}
            onPageChange={setCollectionsOffset}
          />
        </div>
      </div>
    </div>
    </div>
  );
}
