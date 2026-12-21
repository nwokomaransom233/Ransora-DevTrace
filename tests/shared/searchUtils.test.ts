import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { buildFullTextSearchQuery, escapeLikeWildcards } from '@ransora/shared';

void describe('PostgreSQL full-text search (GIN) helpers vs. ILIKE wildcard escaping', () => {
  void it('builds sanitized prefix-aware tsquery expressions explicitly scoped to fts_gin', () => {
    const parsed = buildFullTextSearchQuery('  Socket.IO   auth & rbac  ');

    assert.equal(parsed.primaryStrategy, 'fts_gin');
    assert.deepEqual(parsed.tokens, ['socket', 'io', 'auth', 'rbac']);
    assert.equal(parsed.tsQueryExpression, 'socket & io & auth & rbac:*');
  });

  void it('strips unsafe tsquery operators while returning null for punctuation-only input', () => {
    const unsafe = buildFullTextSearchQuery('!|()&:');
    assert.equal(unsafe.tsQueryExpression, null);
    assert.deepEqual(unsafe.tokens, []);
    assert.equal(unsafe.primaryStrategy, 'fts_gin');
  });

  void it('escapes LIKE/ILIKE wildcards literally without claiming FTS GIN acceleration', () => {
    const escaped = escapeLikeWildcards('100%_done\\test');
    assert.equal(escaped, '100\\%\\_done\\\\test');

    // Verify FTS query builder does not emit SQL LIKE/ILIKE patterns
    const fts = buildFullTextSearchQuery('100% done');
    assert.equal(fts.primaryStrategy, 'fts_gin');
    assert.equal(fts.tsQueryExpression, '100 & done:*');
  });
});
