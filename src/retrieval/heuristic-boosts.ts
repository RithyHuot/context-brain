export interface BoostableChunk {
  chunkId: string;
  score: number;
  content: string;
  lastModified?: Date;
  commitCount30d?: number;
}

const KEYWORD_BOOST = 1.5;
const RECENCY_BOOST = 1.2;
const FREQUENCY_BOOST = 1.1;
const RECENCY_WINDOW_MS = 24 * 60 * 60 * 1000; // 24 hours
const FREQUENCY_THRESHOLD = 5; // commits in 30 days
const MAX_SCORE = 1.0;

/**
 * Build a regex pattern for keyword boundary matching.
 *
 * - Word-character symbols (e.g., handleClick): matched with \b word boundaries
 * - Prefixed/special symbols (e.g., @Component, $watch): matched with
 *   whitespace/punctuation boundary lookbehind/lookahead
 */
export function buildKeywordPattern(keyword: string): RegExp {
  // Escape regex special characters except @
  // Note: $ is intentionally escaped so $watch becomes \$watch (literal dollar)
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // Check if the keyword starts with a non-word-character prefix
  const startsWithSpecial = /^[^a-zA-Z0-9_]/.test(keyword);

  if (startsWithSpecial) {
    // Use whitespace/punctuation boundary: lookbehind for start-of-string or
    // non-word char, lookahead for end-of-string or non-word char
    return new RegExp(`(?:^|(?<=[\\s.,;:!?(){}\\[\\]<>/"'=]))${escaped}(?=$|[\\s.,;:!?(){}\\[\\]<>/"'=])`);
  }

  // Use standard word boundaries for normal identifiers
  return new RegExp(`\\b${escaped}\\b`);
}

/**
 * Apply keyword match boost.
 * 1.5x multiplicative boost per exact symbol match, capped at 1.0 final score.
 */
export function applyKeywordBoost(
  chunk: BoostableChunk,
  keywords: string[],
): BoostableChunk {
  if (keywords.length === 0) return chunk;

  let boostedScore = chunk.score;

  for (const keyword of keywords) {
    const pattern = buildKeywordPattern(keyword);
    if (pattern.test(chunk.content)) {
      boostedScore *= KEYWORD_BOOST;
    }
  }

  return {
    ...chunk,
    score: Math.min(boostedScore, MAX_SCORE),
  };
}

/**
 * Apply recency boost.
 * 1.2x boost for files modified within the last 24 hours.
 */
export function applyRecencyBoost(chunk: BoostableChunk): BoostableChunk {
  if (!chunk.lastModified) return chunk;

  const age = Date.now() - chunk.lastModified.getTime();
  if (age <= RECENCY_WINDOW_MS) {
    return {
      ...chunk,
      score: Math.min(chunk.score * RECENCY_BOOST, MAX_SCORE),
    };
  }

  return chunk;
}

/**
 * Apply frequency boost.
 * 1.1x boost for "hot" files (5+ commits in the last 30 days).
 */
export function applyFrequencyBoost(chunk: BoostableChunk): BoostableChunk {
  if (chunk.commitCount30d === undefined || chunk.commitCount30d < FREQUENCY_THRESHOLD) {
    return chunk;
  }

  return {
    ...chunk,
    score: Math.min(chunk.score * FREQUENCY_BOOST, MAX_SCORE),
  };
}

/**
 * Apply all heuristic boosts in order: keyword -> recency -> frequency.
 * All boosts are multiplicative and the final score is capped at 1.0.
 *
 * Heuristic Boosts (applied post-rerank, in order):
 *  Keyword Match: 1.5x multiplicative boost per exact symbol match
 *  Recency: 1.2x boost for files modified within the last 24 hours
 *  Frequency: 1.1x boost for hot files (5+ commits in the last 30 days)
 */
export function applyHeuristicBoosts(
  chunks: BoostableChunk[],
  keywords: string[],
): BoostableChunk[] {
  return chunks.map((chunk) => {
    let boosted = applyKeywordBoost(chunk, keywords);
    boosted = applyRecencyBoost(boosted);
    boosted = applyFrequencyBoost(boosted);
    return boosted;
  });
}
