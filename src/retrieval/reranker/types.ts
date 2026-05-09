export interface RerankerChunk {
  chunkId: string;
  content: string;
}

export interface RerankerInput {
  query: string;
  chunks: RerankerChunk[];
}

export interface RerankerScore {
  chunkId: string;
  score: number;
}

export interface RerankerResult {
  scores: RerankerScore[];
  tier: 1 | 2 | 3;
}

export interface Reranker {
  rerank(input: RerankerInput): Promise<RerankerResult>;
}
