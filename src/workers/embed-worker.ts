import { Worker, type Job } from 'bullmq';
import { logger } from '../lib/logger.js';
import { queueConfig, workerConfig, jobRetentionConfig } from '../config.js';
import { createRedisConnection } from '../lib/redis.js';
import { processEmbedJob, type EmbedJobData } from './embed-job-processor.js';

export interface EmbedWorkerOptions {
  concurrency?: number;
}

export function createEmbedWorker(options: EmbedWorkerOptions = {}): Worker {
  const { concurrency = 4 } = options;

  const connection = createRedisConnection('embed-worker');

  const worker = new Worker<EmbedJobData>(
    queueConfig.documentEmbedding.name,
    async (job: Job<EmbedJobData>) => {
      logger.info(
        { jobId: job.id, documentId: job.data.documentId },
        'Processing embed job',
      );
      await processEmbedJob(job.data);
    },
    {
      connection,
      concurrency,
      lockDuration: workerConfig.lockDuration,
      stalledInterval: workerConfig.stalledInterval,
      maxStalledCount: workerConfig.maxStalledCount,
      removeOnComplete: { count: jobRetentionConfig.removeOnComplete },
      removeOnFail: { age: jobRetentionConfig.removeOnFailAge },
    },
  );

  worker.on('failed', (job, err) => {
    logger.error(
      { jobId: job?.id, documentId: job?.data?.documentId, err },
      'Embed job failed',
    );
  });

  worker.on('error', (err) => {
    logger.error({ err }, 'Embed worker error');
  });

  worker.on('completed', (job) => {
    logger.info(
      { jobId: job.id, documentId: job.data.documentId },
      'Embed job completed',
    );
  });

  logger.info({ concurrency }, `Embed worker started on ${queueConfig.documentEmbedding.name} queue`);

  return worker;
}
