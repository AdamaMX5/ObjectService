const mongoose = require('mongoose');

// Migrates documents written by the old monolithic server (schema `type`/`appId`)
// to the modular schema (`collectionName`/`app`) so they become visible through the
// new API, which queries by `collectionName`. Non-destructive: the old fields are
// kept, so the migration is reversible and re-runnable. See issue #5.

const MIGRATION_NAME = 'legacy-object-fields-v1';
// A 'running' lock older than this is considered stale (the owning instance likely
// crashed) and may be taken over.
const LOCK_STALE_MS = 10 * 60 * 1000;

// Selects exactly the legacy docs: have `type`, lack `collectionName`. This is what
// makes the migration idempotent — once migrated, a doc has `collectionName` and is
// excluded, so a re-run matches nothing.
function buildLegacyFilter() {
  return { type: { $exists: true }, collectionName: { $exists: false } };
}

// Aggregation-pipeline update: copy type→collectionName and appId→app in place.
// Old fields are intentionally left untouched (non-destructive / reversible).
function buildLegacyPipeline() {
  return [
    {
      $set: {
        collectionName: '$type',
        app: { $ifNull: ['$appId', null] },
      },
    },
  ];
}

function objectsCollection() {
  return mongoose.connection.db.collection('objects');
}

// Core migration. dryRun only counts the matching docs without writing.
// `publicCount` reports how many of the matched legacy docs are isPublic:true and
// would therefore become anonymously readable once they gain a collectionName — so
// an operator can size the public-read exposure before flipping the flag to true.
async function migrateLegacyObjects({ dryRun = false } = {}) {
  const coll = objectsCollection();
  const filter = buildLegacyFilter();

  const matched = await coll.countDocuments(filter);
  if (matched === 0) {
    return { matched: 0, publicCount: 0, migrated: 0, dryRun: Boolean(dryRun) };
  }

  const publicCount = await coll.countDocuments({ ...filter, isPublic: true });
  if (dryRun) {
    return { matched, publicCount, migrated: 0, dryRun: true };
  }

  const res = await coll.updateMany(filter, buildLegacyPipeline());
  return { matched, publicCount, migrated: res.modifiedCount, dryRun: false };
}

function isStaleRunning(lock) {
  return (
    lock.status === 'running' &&
    Date.now() - new Date(lock.startedAt).getTime() >= LOCK_STALE_MS
  );
}

// Runs `migrate` then records the terminal lock state. Shared by the fresh-claim
// and takeover paths.
async function executeAndFinalize(locks, migrate) {
  try {
    const result = await migrate();
    await locks.updateOne(
      { _id: MIGRATION_NAME },
      {
        $set: {
          status: 'completed',
          completedAt: new Date(),
          matched: result.matched,
          migrated: result.migrated,
          publicCount: result.publicCount,
        },
      }
    );
    return { ran: true, ...result };
  } catch (err) {
    await locks.updateOne(
      { _id: MIGRATION_NAME },
      { $set: { status: 'failed', failedAt: new Date(), error: err.message } }
    );
    throw err;
  }
}

// Runs the migration at most once across all instances, guarded by a lock document
// in the `_migrations` collection. The claim is split so each path is atomic:
//   - fresh:   insertOne — a unique _id makes a duplicate deterministically throw
//              11000, so exactly one instance wins the cold-start race.
//   - existing completed         → skip.
//   - existing running & fresh    → skip (another instance owns it).
//   - existing failed / stale-run → optimistic takeover via updateOne matching the
//     observed {startedAt,status}; only the first updater gets modifiedCount===1,
//     so concurrent takeovers can't both proceed.
// The migration itself is idempotent, so even a missed guard could not corrupt data.
// `locks` and `migrate` are injectable so the state machine is testable without a DB.
async function runLegacyMigrationOnce({ dryRun = false, locks, migrate } = {}) {
  if (dryRun) {
    const result = await migrateLegacyObjects({ dryRun: true });
    return { ran: false, dryRun: true, ...result };
  }

  const lockColl = locks || mongoose.connection.db.collection('_migrations');
  const runMigration = migrate || (() => migrateLegacyObjects({ dryRun: false }));

  // 1. Cold-start claim — deterministic 11000 if any lock already exists.
  try {
    await lockColl.insertOne({ _id: MIGRATION_NAME, status: 'running', startedAt: new Date() });
    return await executeAndFinalize(lockColl, runMigration);
  } catch (err) {
    if (err.code !== 11000) throw err;
  }

  // 2. A lock exists — decide based on its state.
  const existing = await lockColl.findOne({ _id: MIGRATION_NAME });
  if (!existing || existing.status === 'completed') {
    return { ran: false, reason: 'already applied' };
  }
  if (existing.status === 'running' && !isStaleRunning(existing)) {
    return { ran: false, reason: 'running on another instance' };
  }

  // 3. failed or stale-running → optimistic takeover; exactly one updater wins.
  const res = await lockColl.updateOne(
    { _id: MIGRATION_NAME, startedAt: existing.startedAt, status: existing.status },
    { $set: { status: 'running', startedAt: new Date() } }
  );
  if (res.modifiedCount !== 1) {
    return { ran: false, reason: 'taken over by another instance' };
  }
  return executeAndFinalize(lockColl, runMigration);
}

module.exports = {
  MIGRATION_NAME,
  LOCK_STALE_MS,
  buildLegacyFilter,
  buildLegacyPipeline,
  migrateLegacyObjects,
  runLegacyMigrationOnce,
};
