const { test } = require('node:test');
const assert = require('node:assert/strict');
const { decideAccess } = require('../src/services/classService');

// Acceptance criteria derived from issue #1:
//   read → readRoles, write → writeRoles, edit → editRoles
//   no class           → allowed (migration: existing collections unchanged)
//   empty role list    → allowed (no restriction beyond baseline auth)
//   non-empty list     → caller must be authenticated AND hold a matching role
//   API-key callers    → always allowed (trusted internal services)

const channels = {
  namespace: 'channels',
  readRoles: ['employee', 'admin'],
  writeRoles: ['admin', 'channel-admin'],
  editRoles: ['admin', 'channel-admin'],
};

test('unregistered namespace → no role check (backwards compatible)', () => {
  assert.equal(decideAccess(null, 'write', null, false), null);
  assert.equal(decideAccess(undefined, 'read', { roles: [] }, false), null);
});

test('API-key callers bypass ACL entirely', () => {
  assert.equal(decideAccess(channels, 'write', null, true), null);
  assert.equal(decideAccess(channels, 'edit', { roles: [] }, true), null);
});

test('empty role list → no restriction beyond baseline auth', () => {
  const open = { namespace: 'open', readRoles: [], writeRoles: [], editRoles: [] };
  assert.equal(decideAccess(open, 'read', null, false), null);
  assert.equal(decideAccess(open, 'write', { roles: [] }, false), null);
});

test('write requires a matching writeRoles entry', () => {
  const ok = decideAccess(channels, 'write', { roles: ['channel-admin'] }, false);
  assert.equal(ok, null);

  const denied = decideAccess(channels, 'write', { roles: ['employee'] }, false);
  assert.ok(denied instanceof Error);
  assert.equal(denied.status, 403);
});

test('edit uses editRoles, not writeRoles/readRoles', () => {
  assert.equal(decideAccess(channels, 'edit', { roles: ['admin'] }, false), null);
  assert.equal(decideAccess(channels, 'edit', { roles: ['employee'] }, false).status, 403);
});

test('read uses readRoles', () => {
  assert.equal(decideAccess(channels, 'read', { roles: ['employee'] }, false), null);
  assert.equal(decideAccess(channels, 'read', { roles: ['guest'] }, false).status, 403);
});

test('unauthenticated caller on a gated operation → 401', () => {
  const denied = decideAccess(channels, 'read', null, false);
  assert.ok(denied instanceof Error);
  assert.equal(denied.status, 401);
});

test('user with no roles array is denied a gated operation', () => {
  const denied = decideAccess(channels, 'write', {}, false);
  assert.equal(denied.status, 403);
});

test('one matching role among several grants access', () => {
  assert.equal(
    decideAccess(channels, 'write', { roles: ['employee', 'channel-admin'] }, false),
    null
  );
});

test('role matching is case-insensitive (issue #2)', () => {
  // JWT carries upper-case roles, class is registered with lower-case roles.
  assert.equal(decideAccess(channels, 'write', { roles: ['CHANNEL-ADMIN'] }, false), null);
  assert.equal(decideAccess(channels, 'read', { roles: ['Employee'] }, false), null);
  assert.equal(decideAccess(channels, 'edit', { roles: ['ADMIN'] }, false), null);
  assert.equal(decideAccess(channels, 'write', { roles: ['EMPLOYEE'] }, false).status, 403);
});
