const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  buildLegacyFilter,
  buildLegacyPipeline,
  runLegacyMigrationOnce,
  MIGRATION_NAME,
  LOCK_STALE_MS,
} = require('../src/migrations/legacyObjectFields');

// Minimal in-memory stand-in for the `_migrations` collection, enough to exercise
// the claim/takeover state machine without a real MongoDB.
function fakeLocks(initial = null) {
  let doc = initial ? { ...initial } : null;
  return {
    get: () => doc,
    async insertOne(d) {
      if (doc) {
        const err = new Error('E11000 duplicate key');
        err.code = 11000;
        throw err;
      }
      doc = { ...d };
      return { insertedId: d._id };
    },
    async findOne() {
      return doc ? { ...doc } : null;
    },
    async updateOne(filter, update) {
      if (!doc || filter._id !== doc._id) return { matchedCount: 0, modifiedCount: 0 };
      if (filter.startedAt !== undefined && String(filter.startedAt) !== String(doc.startedAt)) {
        return { matchedCount: 0, modifiedCount: 0 };
      }
      if (filter.status !== undefined && filter.status !== doc.status) {
        return { matchedCount: 0, modifiedCount: 0 };
      }
      doc = { ...doc, ...update.$set };
      return { matchedCount: 1, modifiedCount: 1 };
    },
  };
}

function countingMigrate(result = { matched: 3, publicCount: 1, migrated: 3, dryRun: false }) {
  const fn = async () => {
    fn.calls += 1;
    return result;
  };
  fn.calls = 0;
  return fn;
}

// Issue #5: migrate legacy type/appId docs to collectionName/app. The DB-touching
// execution + lock are integration-level; here we lock down the query/pipeline shape
// that makes the migration correct, idempotent and non-destructive.

test('filter selects only legacy docs (has type, lacks collectionName)', () => {
  assert.deepEqual(buildLegacyFilter(), {
    type: { $exists: true },
    collectionName: { $exists: false },
  });
});

test('filter is idempotent: a migrated doc (with collectionName) is excluded', () => {
  // The presence check on collectionName is what guarantees re-runs match nothing.
  const f = buildLegacyFilter();
  assert.deepEqual(f.collectionName, { $exists: false });
});

test('pipeline copies type→collectionName and appId→app, non-destructively', () => {
  const pipeline = buildLegacyPipeline();
  assert.equal(pipeline.length, 1);
  const set = pipeline[0].$set;
  assert.equal(set.collectionName, '$type');
  assert.deepEqual(set.app, { $ifNull: ['$appId', null] });
  // No $unset / $project removing old fields → original type/appId are preserved.
  assert.equal('$unset' in pipeline[0], false);
});

test('migration name is stable (lock key must not change)', () => {
  assert.equal(MIGRATION_NAME, 'legacy-object-fields-v1');
});

// --- lock / claim state machine (injected collection + migrate) ---

test('cold-start claim runs the migration and marks the lock completed', async () => {
  const locks = fakeLocks(null);
  const migrate = countingMigrate();
  const res = await runLegacyMigrationOnce({ locks, migrate });

  assert.equal(res.ran, true);
  assert.equal(migrate.calls, 1);
  assert.equal(locks.get().status, 'completed');
  assert.equal(locks.get().migrated, 3);
  assert.equal(locks.get().publicCount, 1);
});

test('a completed lock is skipped (no re-run)', async () => {
  const locks = fakeLocks({ _id: MIGRATION_NAME, status: 'completed' });
  const migrate = countingMigrate();
  const res = await runLegacyMigrationOnce({ locks, migrate });

  assert.equal(res.ran, false);
  assert.match(res.reason, /already applied/);
  assert.equal(migrate.calls, 0);
});

test('a fresh running lock (another instance) is skipped', async () => {
  const locks = fakeLocks({ _id: MIGRATION_NAME, status: 'running', startedAt: new Date() });
  const migrate = countingMigrate();
  const res = await runLegacyMigrationOnce({ locks, migrate });

  assert.equal(res.ran, false);
  assert.match(res.reason, /running on another instance/);
  assert.equal(migrate.calls, 0);
});

test('a stale running lock is taken over and the migration runs', async () => {
  const stale = new Date(Date.now() - LOCK_STALE_MS - 1000);
  const locks = fakeLocks({ _id: MIGRATION_NAME, status: 'running', startedAt: stale });
  const migrate = countingMigrate();
  const res = await runLegacyMigrationOnce({ locks, migrate });

  assert.equal(res.ran, true);
  assert.equal(migrate.calls, 1);
  assert.equal(locks.get().status, 'completed');
});

test('a failed lock is retried (taken over)', async () => {
  const locks = fakeLocks({ _id: MIGRATION_NAME, status: 'failed', startedAt: new Date(0) });
  const migrate = countingMigrate();
  const res = await runLegacyMigrationOnce({ locks, migrate });

  assert.equal(res.ran, true);
  assert.equal(migrate.calls, 1);
});

test('losing the optimistic takeover race skips without running', async () => {
  const stale = new Date(Date.now() - LOCK_STALE_MS - 1000);
  const locks = fakeLocks({ _id: MIGRATION_NAME, status: 'running', startedAt: stale });
  // Simulate another instance winning the takeover updateOne first.
  locks.updateOne = async () => ({ matchedCount: 0, modifiedCount: 0 });
  const migrate = countingMigrate();
  const res = await runLegacyMigrationOnce({ locks, migrate });

  assert.equal(res.ran, false);
  assert.match(res.reason, /taken over/);
  assert.equal(migrate.calls, 0);
});

test('a migration failure marks the lock failed and rethrows', async () => {
  const locks = fakeLocks(null);
  const migrate = async () => {
    throw new Error('boom');
  };
  await assert.rejects(() => runLegacyMigrationOnce({ locks, migrate }), /boom/);
  assert.equal(locks.get().status, 'failed');
  assert.equal(locks.get().error, 'boom');
});
