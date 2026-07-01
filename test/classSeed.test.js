const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  addRole,
  addRoles,
  buildClassSeedPayload,
  MESSANGER_CLASS_SEEDS,
} = require('../src/utils/classSeed');

// Acceptance criteria — issue #9 (add `moderator` to spaces/channels write+edit):
//   writeRoles/editRoles gain `moderator`               → union add.
//   readRoles are NOT changed (product decision)        → carried through untouched.
//   existing readRoles/membershipField/app preserved    → no upsert clobber.
//   idempotent + case-insensitive                        → re-run adds nothing.
//   fresh class uses the issue's defaults                → membershipField/app set.

// --- addRole / addRoles ---

test('addRole appends a missing role, preserving existing order', () => {
  assert.deepEqual(addRole(['admin', 'channel-admin'], 'moderator'), ['admin', 'channel-admin', 'moderator']);
});

test('addRole is a no-op when the role is already present (case-insensitive)', () => {
  assert.deepEqual(addRole(['admin', 'Moderator'], 'moderator'), ['admin', 'Moderator']);
  assert.deepEqual(addRole(['moderator'], 'MODERATOR'), ['moderator']);
});

test('addRole tolerates null/undefined/non-array input', () => {
  assert.deepEqual(addRole(undefined, 'moderator'), ['moderator']);
  assert.deepEqual(addRole(null, 'moderator'), ['moderator']);
});

test('addRoles unions several roles without duplicates', () => {
  assert.deepEqual(addRoles(['admin'], ['moderator', 'admin', 'moderator']), ['admin', 'moderator']);
});

test('addRole does not mutate its input array', () => {
  const input = ['admin'];
  addRole(input, 'moderator');
  assert.deepEqual(input, ['admin']);
});

// --- buildClassSeedPayload ---

const spacesSeed = MESSANGER_CLASS_SEEDS.find((s) => s.namespace === 'spaces');

test('adds moderator to write+edit while preserving readRoles/membershipField/app', () => {
  const existing = {
    namespace: 'spaces',
    readRoles: ['employee', 'admin'],
    writeRoles: ['admin', 'channel-admin'],
    editRoles: ['admin', 'channel-admin'],
    membershipField: 'memberIds',
    app: 'MessangerClient',
  };
  const { payload, changed } = buildClassSeedPayload(existing, spacesSeed);
  assert.equal(changed, true);
  assert.deepEqual(payload.writeRoles, ['admin', 'channel-admin', 'moderator']);
  assert.deepEqual(payload.editRoles, ['admin', 'channel-admin', 'moderator']);
  // readRoles carried through unchanged — moderator is NOT added here.
  assert.deepEqual(payload.readRoles, ['employee', 'admin']);
  assert.equal(payload.membershipField, 'memberIds');
  assert.equal(payload.app, 'MessangerClient');
});

test('readRoles never gains moderator, even on a fresh class', () => {
  const { payload } = buildClassSeedPayload(null, spacesSeed);
  assert.ok(!payload.readRoles.map(String).includes('moderator'));
});

test('is idempotent — re-running once moderator is present changes nothing', () => {
  const already = {
    readRoles: ['employee'],
    writeRoles: ['admin', 'moderator'],
    editRoles: ['admin', 'moderator'],
    membershipField: 'memberIds',
    app: 'MessangerClient',
  };
  const { payload, changed } = buildClassSeedPayload(already, spacesSeed);
  assert.equal(changed, false);
  assert.deepEqual(payload.writeRoles, ['admin', 'moderator']);
  assert.deepEqual(payload.editRoles, ['admin', 'moderator']);
});

test('fresh class (existing null) uses the seed defaults and marks changed', () => {
  const { payload, changed } = buildClassSeedPayload(null, spacesSeed);
  assert.equal(changed, true);
  assert.deepEqual(payload.writeRoles, ['moderator']);
  assert.deepEqual(payload.editRoles, ['moderator']);
  assert.deepEqual(payload.readRoles, []);
  assert.equal(payload.membershipField, 'memberIds');
  assert.equal(payload.app, 'MessangerClient');
});

test('preserves an existing membershipField/app instead of overwriting with defaults', () => {
  const existing = {
    writeRoles: ['admin'],
    editRoles: ['admin'],
    readRoles: [],
    membershipField: 'acl.members',
    app: 'CustomApp',
  };
  const { payload } = buildClassSeedPayload(existing, spacesSeed);
  assert.equal(payload.membershipField, 'acl.members');
  assert.equal(payload.app, 'CustomApp');
});

test('an existing class with null membershipField is NOT given the default (no silent gating)', () => {
  const existing = {
    writeRoles: ['admin'],
    editRoles: ['admin'],
    readRoles: ['employee'],
    membershipField: null,
    app: null,
  };
  const { payload } = buildClassSeedPayload(existing, spacesSeed);
  assert.equal(payload.membershipField, null);
  assert.equal(payload.app, null);
  // still gains moderator on write/edit
  assert.deepEqual(payload.writeRoles, ['admin', 'moderator']);
});

test('both seeded namespaces target spaces and channels with the same role additions', () => {
  assert.deepEqual(
    MESSANGER_CLASS_SEEDS.map((s) => s.namespace).sort(),
    ['channels', 'spaces']
  );
  for (const s of MESSANGER_CLASS_SEEDS) {
    assert.deepEqual(s.addRoles.writeRoles, ['moderator']);
    assert.deepEqual(s.addRoles.editRoles, ['moderator']);
  }
});
