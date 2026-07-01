// Idempotent class-ACL seeding (issue #9).
//
// Adding a role to a registered class via the Admin API is an upsert: `setClass`
// overwrites every field it receives, so a naive "POST with just writeRoles/editRoles"
// silently clobbers the existing `readRoles`/`membershipField`. This helper builds a
// SAFE upsert payload instead: it reads the current definition, unions the new roles
// into write/edit, and carries every other field through unchanged. Re-running it is
// a no-op once the roles are present.
//
// The logic is pure (no I/O) so it is exhaustively unit-testable; the runnable
// provisioning lives in scripts/seedMessangerClasses.js.

// Case-insensitive union add — matches the service's case-insensitive role handling
// (see utils/roles), so "Moderator" and "moderator" never both land in the list.
// Preserves existing entries (and their casing/order) and appends only when absent.
function addRole(roles, role) {
  const list = Array.isArray(roles) ? [...roles] : [];
  const exists = list.some((r) => String(r).toLowerCase() === String(role).toLowerCase());
  return exists ? list : [...list, role];
}

function addRoles(roles, toAdd = []) {
  return toAdd.reduce((acc, r) => addRole(acc, r), Array.isArray(roles) ? [...roles] : []);
}

// Computes the full upsert payload for one class from its current definition
// (`existing`, or null when the class is not yet registered) and a seed spec.
// Returns { payload, changed }:
//   - payload: { readRoles, writeRoles, editRoles, membershipField, app } — every
//     field explicit so the upsert never clobbers a value that must be preserved.
//   - changed: whether write/edit actually gained a role (or the class is new) —
//     purely for operator logging; the upsert is safe to apply either way.
//
// Only writeRoles/editRoles receive seed.addRoles. readRoles, membershipField and
// app are carried through from `existing`; seed.defaults supply them ONLY when the
// class is created fresh.
function buildClassSeedPayload(existing, seed) {
  const base = existing || {};
  const defaults = seed.defaults || {};

  const writeRoles = addRoles(base.writeRoles, seed.addRoles?.writeRoles);
  const editRoles = addRoles(base.editRoles, seed.addRoles?.editRoles);
  // Defaults apply ONLY when creating a class fresh. For an existing class every
  // non-role field is carried through verbatim — including an explicit null — so
  // the seed never injects member-gating (or an app tag) that wasn't already there.
  const readRoles = existing ? (Array.isArray(base.readRoles) ? [...base.readRoles] : []) : (defaults.readRoles ?? []);
  const membershipField = existing ? (base.membershipField ?? null) : (defaults.membershipField ?? null);
  const app = existing ? (base.app ?? null) : (defaults.app ?? null);

  const prevWrite = Array.isArray(base.writeRoles) ? base.writeRoles.length : 0;
  const prevEdit = Array.isArray(base.editRoles) ? base.editRoles.length : 0;
  const changed = !existing || writeRoles.length !== prevWrite || editRoles.length !== prevEdit;

  return { payload: { readRoles, writeRoles, editRoles, membershipField, app }, changed };
}

// Issue #9: MessangerClient's `moderator` role must be able to create/manage
// spaces & channels. `admin`/`channel-admin` were already granted server-side
// (MessangerClient #6); this adds `moderator` to write+edit only. readRoles are
// intentionally left untouched (product decision) — membershipField still gates
// per-object reads, so read moderation runs via membership/MessageService, not a
// blanket read role. `defaults` mirror MessangerClient #6 for a fresh install.
const MESSANGER_CLASS_SEEDS = [
  {
    namespace: 'spaces',
    addRoles: { writeRoles: ['moderator'], editRoles: ['moderator'] },
    defaults: { membershipField: 'memberIds', app: 'MessangerClient' },
  },
  {
    namespace: 'channels',
    addRoles: { writeRoles: ['moderator'], editRoles: ['moderator'] },
    defaults: { membershipField: 'memberIds', app: 'MessangerClient' },
  },
];

module.exports = { addRole, addRoles, buildClassSeedPayload, MESSANGER_CLASS_SEEDS };
