const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  LIVE_FILTER,
  notDeletedFilter,
  canIncludeDeleted,
  resolveIncludeDeleted,
} = require('../src/utils/softDelete');

// Acceptance criteria — soft-delete (issue #10):
//   DELETE sets a flag instead of removing → deletedAt marker (service-level, DB).
//   Reads exclude soft-deleted by default   → notDeletedFilter adds { deletedAt: null }.
//   Explicit includeDeleted for privileged   → only admin / API-key may opt in.
//   Legacy docs without the field count as live → { deletedAt: null } matches absent.

// --- notDeletedFilter: the Mongo fragment merged into read queries ---

test('notDeletedFilter() excludes deleted docs by default', () => {
  assert.deepEqual(notDeletedFilter(false), { deletedAt: null });
  assert.deepEqual(notDeletedFilter(undefined), { deletedAt: null });
});

test('notDeletedFilter(true) adds no constraint (includes deleted)', () => {
  assert.deepEqual(notDeletedFilter(true), {});
});

test('notDeletedFilter returns a fresh object each call (no shared mutation)', () => {
  const a = notDeletedFilter(false);
  a.collectionName = 'x';
  assert.deepEqual(LIVE_FILTER, { deletedAt: null });
  assert.deepEqual(notDeletedFilter(false), { deletedAt: null });
});

// --- canIncludeDeleted: who may see soft-deleted objects ---

test('API-key callers may include deleted', () => {
  assert.equal(canIncludeDeleted({ user: null, isApiKey: true }), true);
});

test('admins may include deleted (case-insensitive, issue #2)', () => {
  assert.equal(canIncludeDeleted({ user: { roles: ['admin'] } }), true);
  assert.equal(canIncludeDeleted({ user: { roles: ['ADMIN'] } }), true);
});

test('regular users and anonymous may not include deleted', () => {
  assert.equal(canIncludeDeleted({ user: { roles: ['employee'] } }), false);
  assert.equal(canIncludeDeleted({ user: null }), false);
  assert.equal(canIncludeDeleted({}), false);
});

// --- resolveIncludeDeleted: request flag AND permission ---

test('resolveIncludeDeleted honors the flag only for privileged callers', () => {
  assert.equal(resolveIncludeDeleted(true, { user: { roles: ['admin'] } }), true);
  assert.equal(resolveIncludeDeleted(true, { user: null, isApiKey: true }), true);
});

test('resolveIncludeDeleted denies non-privileged callers even when requested', () => {
  assert.equal(resolveIncludeDeleted(true, { user: { roles: ['employee'] } }), false);
  assert.equal(resolveIncludeDeleted(true, { user: null }), false);
});

test('resolveIncludeDeleted is false when not requested, even for admins', () => {
  assert.equal(resolveIncludeDeleted(false, { user: { roles: ['admin'] } }), false);
  assert.equal(resolveIncludeDeleted(undefined, { user: null, isApiKey: true }), false);
});
