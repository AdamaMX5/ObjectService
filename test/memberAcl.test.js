const { test } = require('node:test');
const assert = require('node:assert/strict');
const classSvc = require('../src/services/classService');
const { decideMembership, membershipFilterFor, _cache } = classSvc;

// Seeds the in-memory class cache so membershipFilterFor resolves without a DB.
// getClass returns the cached def while expires is in the future.
function seedClass(def) {
  _cache.set(def.namespace, { def, expires: Date.now() + 60000 });
}

// Acceptance criteria — member-level ACL (follow-up to issue #1, open question
// "Member-Level-ACL: sub ∈ data.memberIds"):
//   membershipField unset            → no membership restriction (role ACL only)
//   operation 'write' (create)       → not gated by membership
//   API-key caller                   → bypass
//   admin role                       → bypass (moderation: edit/manage members)
//   read of a public object          → allowed regardless of membership
//   edit of a public object          → still requires membership/admin
//   member (sub ∈ array)             → allowed
//   non-member                       → 403
//   unauthenticated on gated op      → 401

const channels = {
  namespace: 'channels',
  readRoles: ['employee', 'admin'],
  editRoles: ['admin', 'channel-admin'],
  membershipField: 'memberIds',
};

const privateDoc = { isPublic: false, data: { memberIds: ['u1', 'u2'] } };
const publicDoc = { isPublic: true, data: { memberIds: ['u1'] } };

test('no membershipField on the class → no membership check', () => {
  const roleOnly = { namespace: 'x', readRoles: ['employee'] };
  assert.equal(decideMembership(roleOnly, 'read', { sub: 'nobody' }, privateDoc, false), null);
  assert.equal(decideMembership(roleOnly, 'edit', { sub: 'nobody' }, privateDoc, false), null);
});

test('no class definition → no membership check', () => {
  assert.equal(decideMembership(null, 'read', { sub: 'nobody' }, privateDoc, false), null);
});

test('write/create is never gated by membership', () => {
  assert.equal(decideMembership(channels, 'write', { sub: 'nobody' }, null, false), null);
});

test('API-key callers bypass membership', () => {
  assert.equal(decideMembership(channels, 'read', null, privateDoc, true), null);
  assert.equal(decideMembership(channels, 'edit', { sub: 'nobody' }, privateDoc, true), null);
});

test('admin role bypasses membership (read and edit)', () => {
  const admin = { sub: 'mod', roles: ['admin'] };
  assert.equal(decideMembership(channels, 'read', admin, privateDoc, false), null);
  assert.equal(decideMembership(channels, 'edit', admin, privateDoc, false), null);
});

test('admin bypass is case-insensitive (issue #2)', () => {
  const admin = { sub: 'mod', roles: ['ADMIN'] };
  assert.equal(decideMembership(channels, 'edit', admin, privateDoc, false), null);
});

test('member may read and edit', () => {
  const member = { sub: 'u1', roles: ['employee'] };
  assert.equal(decideMembership(channels, 'read', member, privateDoc, false), null);
  assert.equal(decideMembership(channels, 'edit', member, privateDoc, false), null);
});

test('non-member is denied with 403', () => {
  const outsider = { sub: 'u9', roles: ['employee'] };
  const denied = decideMembership(channels, 'read', outsider, privateDoc, false);
  assert.ok(denied instanceof Error);
  assert.equal(denied.status, 403);
  assert.equal(decideMembership(channels, 'edit', outsider, privateDoc, false).status, 403);
});

test('public object: read is allowed for non-members, edit is not', () => {
  const outsider = { sub: 'u9', roles: ['employee'] };
  assert.equal(decideMembership(channels, 'read', outsider, publicDoc, false), null);
  assert.equal(decideMembership(channels, 'edit', outsider, publicDoc, false).status, 403);
});

test('unauthenticated caller on a gated membership op → 401', () => {
  const denied = decideMembership(channels, 'read', null, privateDoc, false);
  assert.ok(denied instanceof Error);
  assert.equal(denied.status, 401);
});

test('missing or empty member array → non-member denied', () => {
  const noArray = { isPublic: false, data: {} };
  const emptyArray = { isPublic: false, data: { memberIds: [] } };
  assert.equal(decideMembership(channels, 'read', { sub: 'u1' }, noArray, false).status, 403);
  assert.equal(decideMembership(channels, 'read', { sub: 'u1' }, emptyArray, false).status, 403);
});

test('member ids are compared as strings (numeric sub matches)', () => {
  const numericDoc = { isPublic: false, data: { memberIds: [42, 7] } };
  assert.equal(decideMembership(channels, 'read', { sub: 42 }, numericDoc, false), null);
  assert.equal(decideMembership(channels, 'read', { sub: '42' }, numericDoc, false), null);
  assert.equal(decideMembership(channels, 'read', { sub: 99 }, numericDoc, false).status, 403);
});

test('dot-path membershipField resolves nested arrays', () => {
  const nested = { namespace: 'n', membershipField: 'acl.members' };
  const doc = { isPublic: false, data: { acl: { members: ['u1'] } } };
  assert.equal(decideMembership(nested, 'read', { sub: 'u1' }, doc, false), null);
  assert.equal(decideMembership(nested, 'read', { sub: 'u2' }, doc, false).status, 403);
});

// --- membershipFilterFor (list/search restriction) ---

test('membershipFilterFor: API-key → null (no restriction)', async () => {
  seedClass({ namespace: 'flt-apikey', membershipField: 'memberIds' });
  assert.equal(await membershipFilterFor({ namespace: 'flt-apikey', user: null, isApiKey: true }), null);
});

test('membershipFilterFor: class without membershipField → null', async () => {
  seedClass({ namespace: 'flt-role', readRoles: ['employee'] });
  assert.equal(await membershipFilterFor({ namespace: 'flt-role', user: { sub: 'u1' } }), null);
});

test('membershipFilterFor: admin → null (sees everything)', async () => {
  seedClass({ namespace: 'flt-admin', membershipField: 'memberIds' });
  assert.equal(
    await membershipFilterFor({ namespace: 'flt-admin', user: { sub: 'mod', roles: ['admin'] } }),
    null
  );
});

test('membershipFilterFor: member user → $or of public and own membership', async () => {
  seedClass({ namespace: 'flt-member', membershipField: 'memberIds' });
  const filter = await membershipFilterFor({ namespace: 'flt-member', user: { sub: 'u1' } });
  assert.deepEqual(filter, { $or: [{ isPublic: true }, { 'data.memberIds': 'u1' }] });
});

test('membershipFilterFor: unauthenticated → public-only', async () => {
  seedClass({ namespace: 'flt-anon', membershipField: 'memberIds' });
  const filter = await membershipFilterFor({ namespace: 'flt-anon', user: null });
  assert.deepEqual(filter, { $or: [{ isPublic: true }] });
});
