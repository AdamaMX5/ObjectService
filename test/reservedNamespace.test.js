const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  RESERVED_PREFIX,
  isReservedNamespace,
  assertNotReserved,
} = require('../src/utils/reservedNamespace');

// Acceptance criteria — reserved namespace guard (issue #7):
//   `_`-prefixed collection/namespace values are rejected with 400, for BOTH
//   read (GET list/single, GraphQL getObject/listObjects/searchObjects) and
//   write (POST/PUT/PATCH/DELETE/restore/purge, GraphQL createObject) — the
//   team decided to gate generally, not just on writes, for consistency.
//   `isReservedNamespace` is a pure predicate; `assertNotReserved` throws a
//   400-tagged Error built on top of it. Non-string / nullish input must never
//   be treated as reserved (defensive default: false, not a thrown error).

// --- RESERVED_PREFIX ---

test('RESERVED_PREFIX is the underscore character', () => {
  assert.equal(RESERVED_PREFIX, '_');
});

// --- isReservedNamespace: predicate ---

test('rejects known system namespaces', () => {
  assert.equal(isReservedNamespace('_classes'), true);
  assert.equal(isReservedNamespace('_migrations'), true);
});

test('rejects any string starting with the underscore prefix', () => {
  assert.equal(isReservedNamespace('_'), true);
  assert.equal(isReservedNamespace('_x'), true);
  assert.equal(isReservedNamespace('__double'), true);
});

test('accepts ordinary namespaces', () => {
  assert.equal(isReservedNamespace('channels'), false);
  assert.equal(isReservedNamespace('spaces'), false);
});

test('underscore elsewhere in the name (not a prefix) is not reserved', () => {
  assert.equal(isReservedNamespace('my_collection'), false);
  assert.equal(isReservedNamespace('foo_bar_baz'), false);
});

test('empty string is not reserved (no leading underscore present)', () => {
  assert.equal(isReservedNamespace(''), false);
});

test('case is irrelevant — the check is purely prefix-based', () => {
  assert.equal(isReservedNamespace('_Classes'), true);
  assert.equal(isReservedNamespace('_MIGRATIONS'), true);
});

test('non-string / nullish input is never reserved (defensive default)', () => {
  assert.equal(isReservedNamespace(undefined), false);
  assert.equal(isReservedNamespace(null), false);
  assert.equal(isReservedNamespace(123), false);
  assert.equal(isReservedNamespace(0), false);
  assert.equal(isReservedNamespace(true), false);
  assert.equal(isReservedNamespace(false), false);
  assert.equal(isReservedNamespace({}), false);
  assert.equal(isReservedNamespace([]), false);
  assert.equal(isReservedNamespace(['_classes']), false);
});

// --- assertNotReserved: throws a 400-tagged Error, or is a no-op ---

test('throws a 400-tagged Error for reserved namespaces', () => {
  assert.throws(() => assertNotReserved('_classes'), (err) => {
    assert.ok(err instanceof Error);
    assert.equal(err.status, 400);
    return true;
  });
});

test('error message mentions the offending namespace', () => {
  try {
    assertNotReserved('_migrations');
    assert.fail('expected assertNotReserved to throw');
  } catch (err) {
    assert.match(err.message, /_migrations/);
  }
});

test('is a no-op (returns undefined, does not throw) for ordinary namespaces', () => {
  assert.equal(assertNotReserved('channels'), undefined);
  assert.equal(assertNotReserved('spaces'), undefined);
  assert.equal(assertNotReserved('my_collection'), undefined);
});

test('is a no-op for non-string / nullish input (not this guard\'s concern)', () => {
  assert.equal(assertNotReserved(undefined), undefined);
  assert.equal(assertNotReserved(null), undefined);
  assert.equal(assertNotReserved(123), undefined);
});

test('the sole underscore namespace ("_") is rejected', () => {
  assert.throws(() => assertNotReserved('_'), (err) => err.status === 400);
});
