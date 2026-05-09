-- Trigram GIN index on document_chunks.content to support the pg_trgm
-- similarity() fallback in fts-search.ts. Without this index, the trigram
-- path degrades to a full sequential scan of the collection's chunks.
--
-- pg_trgm extension was already enabled in migration 0000.
CREATE INDEX IF NOT EXISTS "document_chunks_content_trgm_idx"
  ON "document_chunks"
  USING GIN ("content" gin_trgm_ops);
