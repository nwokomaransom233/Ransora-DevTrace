/**
 * Full-text search (FTS) query normalization utilities.
 *
 * PostgreSQL Indexing Distinction (Approved Architecture Decision #5):
 * - Level 3 indexes task text using PostgreSQL's built-in `to_tsvector` + `GIN` index.
 * - A `to_tsvector` GIN index accelerates token/lexeme full-text search predicates
 *   (`tsvector @@ tsquery`), such as `websearch_to_tsquery` / `plainto_tsquery` /
 *   prefix `to_tsquery('token:*')`.
 * - A `to_tsvector` GIN index does NOT accelerate arbitrary `ILIKE '%substring%'`
 *   substring scans, which require sequential scans or trigram indexes.
 */

export type SearchExecutionStrategy = 'fts_gin' | 'ilike_substring_unindexed_by_fts';

export interface ParsedSearchQuery {
  readonly normalized: string;
  readonly tokens: readonly string[];
  readonly tsQueryExpression: string | null;
  readonly primaryStrategy: SearchExecutionStrategy;
}

const FTS_TOKEN_PATTERN = /[\p{L}\p{N}_-]+/gu;

/**
 * Extracts safe alphanumeric/word tokens from user search text and builds a
 * prefix-aware PostgreSQL `to_tsquery` expression (e.g. `"api & auth:*"`)
 * free of tsquery operator injection characters (`!`, `&`, `|`, `:`, `(`, `)`).
 */
export function buildFullTextSearchQuery(rawSearch: string): ParsedSearchQuery {
  const normalized = rawSearch.trim();
  if (normalized === '') {
    return {
      normalized: '',
      tokens: [],
      tsQueryExpression: null,
      primaryStrategy: 'fts_gin',
    };
  }

  const rawMatches = normalized.match(FTS_TOKEN_PATTERN) ?? [];
  const tokens = rawMatches
    .map((token) => token.replace(/^[-_]+|[-_]+$/g, '').toLowerCase())
    .filter((token) => token.length > 0);

  if (tokens.length === 0) {
    return {
      normalized,
      tokens: [],
      tsQueryExpression: null,
      primaryStrategy: 'fts_gin',
    };
  }

  const tsTerms = tokens.map((token, index) => {
    const safeToken = token.replace(/[^a-z0-9\p{L}\p{N}]/gu, '');
    if (safeToken === '') {
      return null;
    }
    return index === tokens.length - 1 ? `${safeToken}:*` : safeToken;
  });

  const filteredTerms = tsTerms.filter((term): term is string => term !== null);

  return {
    normalized,
    tokens,
    tsQueryExpression: filteredTerms.length > 0 ? filteredTerms.join(' & ') : null,
    primaryStrategy: 'fts_gin',
  };
}

/**
 * Escapes `%`, `_`, and `\` so any literal wildcard characters in text do not act
 * as pattern wildcards when compared in SQL `LIKE`/`ILIKE` contexts.
 * Note: `ILIKE '%...%'` queries are NOT accelerated by a `to_tsvector` GIN index.
 */
export function escapeLikeWildcards(rawValue: string): string {
  return rawValue.replace(/[\\%_]/g, (char) => `\\${char}`);
}
