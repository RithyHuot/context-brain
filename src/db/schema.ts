import {
  pgTable,
  uuid,
  varchar,
  text,
  integer,
  timestamp,
  jsonb,
  index,
  customType,
} from 'drizzle-orm/pg-core';
import { relations } from 'drizzle-orm';

// ── Custom Types ────────────────────────────────────

const vector = customType<{
  data: number[];
  driverValue: string;
  config: { dimensions: number };
}>({
  dataType(config) {
    return `vector(${config?.dimensions ?? 768})`;
  },
  fromDriver(value: unknown): number[] {
    // pgvector returns '[1,2,3]' string format
    if (typeof value !== 'string') return [];
    return value
      .slice(1, -1)
      .split(',')
      .map(Number);
  },
  toDriver(value: number[]): string {
    return `[${value.join(',')}]`;
  },
});

const tsvector = customType<{
  data: string;
  driverValue: string;
}>({
  dataType() {
    return 'tsvector';
  },
  fromDriver(value: unknown): string {
    if (typeof value !== 'string') return '';
    return value;
  },
  toDriver(value: string): string {
    return value;
  },
});

// ── Collections ─────────────────────────────────────

export const collections = pgTable(
  'collections',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: varchar('name', { length: 255 }).notNull(),
    description: text('description'),
    embeddingProvider: varchar('embedding_provider', { length: 100 })
      .notNull()
      .default('ollama'),
    embeddingModel: varchar('embedding_model', { length: 100 })
      .notNull()
      .default('nomic-embed-text-v2-moe'),
    embeddingDimensions: integer('embedding_dimensions').notNull().default(768),
    chunkingConfig: jsonb('chunking_config')
      .notNull()
      .default({
        strategy: 'markdown',
        maxChunkSize: 1500,
        overlap: 200,
        summarizeChunks: true,
      }),
    sourcePath: varchar('source_path', { length: 500 }),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
    metadata: jsonb('metadata'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('collections_name_idx').on(table.name),
    index('collections_source_path_idx').on(table.sourcePath),
  ],
);

// ── Documents ───────────────────────────────────────

export const documents = pgTable(
  'documents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    collectionId: uuid('collection_id')
      .notNull()
      .references(() => collections.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 500 }).notNull(),
    mimeType: varchar('mime_type', { length: 100 }).notNull(),
    content: text('content').notNull(),
    contentHash: varchar('content_hash', { length: 64 }),
    documentType: varchar('document_type', { length: 100 }).default('other'),
    source: varchar('source', { length: 255 }),
    metadata: jsonb('metadata'),
    status: varchar('status', { length: 50 }).notNull().default('unprocessed'),
    errorMessage: text('error_message'),
    tokenCount: integer('token_count'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('documents_collection_id_idx').on(table.collectionId),
    index('documents_content_hash_idx').on(table.contentHash),
    index('documents_status_idx').on(table.status),
  ],
);

// ── Document Chunks ─────────────────────────────────

export const documentChunks = pgTable(
  'document_chunks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    documentId: uuid('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    collectionId: uuid('collection_id')
      .notNull()
      .references(() => collections.id, { onDelete: 'cascade' }),
    content: text('content').notNull(),
    chunkIndex: integer('chunk_index').notNull(),
    tokenCount: integer('token_count'),
    embedding: vector('embedding', { dimensions: 768 }),
    searchVector: tsvector('search_vector'),
    metadata: jsonb('metadata'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('document_chunks_document_id_idx').on(table.documentId),
    index('document_chunks_collection_id_idx').on(table.collectionId),
  ],
);

// ── Conversations ───────────────────────────────────

export const conversations = pgTable(
  'conversations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    title: text('title'),
    collectionId: uuid('collection_id')
      .notNull()
      .references(() => collections.id, { onDelete: 'cascade' }),
    status: varchar('status', { length: 50 }).notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('conversations_collection_id_idx').on(table.collectionId),
  ],
);

// ── Conversation Messages ───────────────────────────

export const conversationMessages = pgTable(
  'conversation_messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    role: varchar('role', { length: 50 }).notNull(),
    content: text('content').notNull(),
    sources: jsonb('sources'),
    metadata: jsonb('metadata'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('conversation_messages_conversation_id_idx').on(
      table.conversationId,
    ),
  ],
);

// ── Relations ───────────────────────────────────────

export const collectionsRelations = relations(collections, ({ many }) => ({
  documents: many(documents),
  conversations: many(conversations),
  documentChunks: many(documentChunks),
}));

export const documentsRelations = relations(documents, ({ one, many }) => ({
  collection: one(collections, {
    fields: [documents.collectionId],
    references: [collections.id],
  }),
  chunks: many(documentChunks),
}));

export const documentChunksRelations = relations(
  documentChunks,
  ({ one }) => ({
    document: one(documents, {
      fields: [documentChunks.documentId],
      references: [documents.id],
    }),
    collection: one(collections, {
      fields: [documentChunks.collectionId],
      references: [collections.id],
    }),
  }),
);

export const conversationsRelations = relations(
  conversations,
  ({ one, many }) => ({
    collection: one(collections, {
      fields: [conversations.collectionId],
      references: [collections.id],
    }),
    messages: many(conversationMessages),
  }),
);

export const conversationMessagesRelations = relations(
  conversationMessages,
  ({ one }) => ({
    conversation: one(conversations, {
      fields: [conversationMessages.conversationId],
      references: [conversations.id],
    }),
  }),
);
