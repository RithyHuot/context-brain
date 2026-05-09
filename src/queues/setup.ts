import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { queueConfig, jobRetentionConfig } from '../config.js';
import { logger } from '../lib/logger.js';

export interface AppQueues {
  indexing: Queue;
  documentEmbedding: Queue;
  maintenance: Queue;
  addDiscoveryJob: (collectionId: string, sourcePath: string) => Promise<void>;
  addChunkJob: (documentId: string, collectionId: string) => Promise<void>;
  closeAll: () => Promise<void>;
}

export function createQueues(connection: Redis): AppQueues {
  const defaultRemoveOnFail = { age: jobRetentionConfig.removeOnFailAge };
  const defaultRemoveOnComplete = { count: jobRetentionConfig.removeOnComplete };

  const indexing = new Queue(queueConfig.indexing.name, {
    connection,
    defaultJobOptions: {
      attempts: queueConfig.indexing.retryAttempts,
      backoff: {
        type: 'exponential',
        delay: queueConfig.indexing.retryDelay,
      },
      removeOnFail: defaultRemoveOnFail,
      removeOnComplete: defaultRemoveOnComplete,
    },
  });

  const documentEmbedding = new Queue(queueConfig.documentEmbedding.name, {
    connection,
    defaultJobOptions: {
      attempts: queueConfig.documentEmbedding.retryAttempts,
      backoff: {
        type: 'exponential',
        delay: queueConfig.documentEmbedding.retryDelay,
      },
      removeOnFail: defaultRemoveOnFail,
      removeOnComplete: defaultRemoveOnComplete,
    },
  });

  const maintenance = new Queue(queueConfig.maintenance.name, {
    connection,
    defaultJobOptions: {
      attempts: queueConfig.maintenance.retryAttempts,
      removeOnFail: defaultRemoveOnFail,
      removeOnComplete: defaultRemoveOnComplete,
    },
  });

  async function addDiscoveryJob(collectionId: string, sourcePath: string): Promise<void> {
    await indexing.add(
      'discover',
      { collectionId, sourcePath },
      { jobId: `discover-${collectionId}` },
    );
    logger.info({ collectionId, sourcePath }, 'Discovery job enqueued');
  }

  async function addChunkJob(documentId: string, collectionId: string): Promise<void> {
    await documentEmbedding.add(
      'chunk',
      { documentId, collectionId },
      { jobId: `chunk-${documentId}` },
    );
    logger.debug({ documentId, collectionId }, 'Chunk job enqueued');
  }

  async function closeAll(): Promise<void> {
    await Promise.all([
      indexing.close(),
      documentEmbedding.close(),
      maintenance.close(),
    ]);
    logger.info('All queues closed');
  }

  return {
    indexing,
    documentEmbedding,
    maintenance,
    addDiscoveryJob,
    addChunkJob,
    closeAll,
  };
}
