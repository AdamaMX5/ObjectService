// Provisions the MessangerClient class ACLs so `moderator` can create/manage
// `spaces` and `channels` (issue #9). Safe & idempotent: reads each current class
// definition and unions `moderator` into writeRoles/editRoles WITHOUT clobbering the
// existing readRoles/membershipField/app (see utils/classSeed for the pure logic).
//
// Usage:
//   node scripts/seedMessangerClasses.js         # apply
//   node scripts/seedMessangerClasses.js --dry    # preview only, write nothing
//   npm run seed:messanger-classes
//
// Requires MONGODB_URI (see .env). Actor recorded in updatedBy via SEED_ACTOR
// (default "seed:issue-9"). Cache invalidation is handled by upsertClass.
require('dotenv').config();
const mongoose = require('mongoose');
const { connectDatabase } = require('../src/config/database');
const classSvc = require('../src/services/classService');
const { MESSANGER_CLASS_SEEDS, buildClassSeedPayload } = require('../src/utils/classSeed');

async function seedClasses({ dryRun = false, actor = 'seed:issue-9' } = {}) {
  const results = [];
  for (const seed of MESSANGER_CLASS_SEEDS) {
    const existing = await classSvc.getClassByNamespace(seed.namespace);
    const { payload, changed } = buildClassSeedPayload(existing, seed);

    console.log(
      `[seed] ${seed.namespace}: ${existing ? 'exists' : 'new'}${changed ? '' : ' (no change)'}\n` +
        `        writeRoles=${JSON.stringify(payload.writeRoles)} ` +
        `editRoles=${JSON.stringify(payload.editRoles)}\n` +
        `        readRoles=${JSON.stringify(payload.readRoles)} ` +
        `membershipField=${JSON.stringify(payload.membershipField)} app=${JSON.stringify(payload.app)}`
    );

    if (!dryRun) {
      await classSvc.upsertClass(seed.namespace, payload, actor);
    }
    results.push({ namespace: seed.namespace, changed, applied: !dryRun });
  }
  return results;
}

async function main() {
  const dryRun = process.argv.includes('--dry');
  const actor = process.env.SEED_ACTOR || 'seed:issue-9';

  await connectDatabase();
  try {
    await seedClasses({ dryRun, actor });
    console.log(`[seed] done${dryRun ? ' (dry run — nothing written)' : ''}`);
  } finally {
    await mongoose.disconnect();
  }
}

// Only run when invoked directly, so the pure seedClasses is importable/testable.
if (require.main === module) {
  main().catch((err) => {
    console.error('[seed] failed:', err.message);
    process.exit(1);
  });
}

module.exports = { seedClasses };
