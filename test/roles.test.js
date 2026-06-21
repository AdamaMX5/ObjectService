const { test } = require('node:test');
const assert = require('node:assert/strict');
const { hasRole, hasAnyRole, isAdmin } = require('../src/utils/roles');

// Issue #2: role matching must be case-insensitive because AuthService emits
// roles like "ADMIN" while the codebase historically used lowercase literals.

test('isAdmin matches regardless of casing', () => {
  assert.equal(isAdmin({ roles: ['ADMIN'] }), true);
  assert.equal(isAdmin({ roles: ['admin'] }), true);
  assert.equal(isAdmin({ roles: ['Admin'] }), true);
  assert.equal(isAdmin({ roles: ['employee'] }), false);
});

test('isAdmin is safe on missing/invalid roles', () => {
  assert.equal(isAdmin(null), false);
  assert.equal(isAdmin({}), false);
  assert.equal(isAdmin({ roles: null }), false);
  assert.equal(isAdmin({ roles: 'admin' }), false); // not an array
});

test('hasRole is case-insensitive', () => {
  assert.equal(hasRole({ roles: ['Channel-Admin'] }, 'channel-admin'), true);
  assert.equal(hasRole({ roles: ['employee'] }, 'EMPLOYEE'), true);
  assert.equal(hasRole({ roles: ['guest'] }, 'admin'), false);
});

test('hasAnyRole matches across casing and returns false on empty allow-list', () => {
  assert.equal(hasAnyRole({ roles: ['ADMIN'] }, ['channel-admin', 'admin']), true);
  assert.equal(hasAnyRole({ roles: ['Employee'] }, ['admin']), false);
  assert.equal(hasAnyRole({ roles: ['admin'] }, []), false);
  assert.equal(hasAnyRole({ roles: ['admin'] }, undefined), false);
});
