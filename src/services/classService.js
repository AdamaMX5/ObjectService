const ClassDefinition = require('../models/ClassDefinition');
const { hasAnyRole } = require('../utils/roles');

// Maps the abstract operation to the role list that gates it.
const OP_ROLE_FIELD = { read: 'readRoles', write: 'writeRoles', edit: 'editRoles' };

// In-memory cache: namespace → { def, expires }. Class definitions change rarely
// and every object request needs a lookup, so cache them with a short TTL.
// Mutations invalidate the affected entry immediately so an admin sees the new
// rules without waiting for the TTL.
const cache = new Map();
const CACHE_TTL_MS = parseInt(process.env.CLASS_CACHE_TTL_MS || '30000', 10);

function invalidate(namespace) {
  cache.delete(namespace);
}

async function getClass(namespace) {
  const cached = cache.get(namespace);
  if (cached && cached.expires > Date.now()) return cached.def;

  // lean() — read-only lookup on the hot path, no Mongoose document overhead.
  const def = await ClassDefinition.findOne({ namespace }).lean();
  cache.set(namespace, { def, expires: Date.now() + CACHE_TTL_MS });
  return def;
}

function normalizeRoles(roles) {
  if (roles === undefined) return undefined;
  if (!Array.isArray(roles)) {
    throw Object.assign(new Error('Roles must be an array of strings'), { status: 400 });
  }
  return [...new Set(roles.map((r) => String(r).trim()).filter(Boolean))];
}

// Creates or updates a class definition (idempotent upsert keyed on namespace).
// Omitted role fields keep their previous value on update / default to [] on create.
async function upsertClass(namespace, { readRoles, writeRoles, editRoles, app } = {}, actor = null) {
  if (!namespace || !String(namespace).trim()) {
    throw Object.assign(new Error('"namespace" is required'), { status: 400 });
  }
  const ns = String(namespace).trim();

  const set = { updatedBy: actor };
  const normRead = normalizeRoles(readRoles);
  const normWrite = normalizeRoles(writeRoles);
  const normEdit = normalizeRoles(editRoles);
  if (normRead !== undefined) set.readRoles = normRead;
  if (normWrite !== undefined) set.writeRoles = normWrite;
  if (normEdit !== undefined) set.editRoles = normEdit;
  if (app !== undefined) set.app = app;

  const def = await ClassDefinition.findOneAndUpdate(
    { namespace: ns },
    { $set: set, $setOnInsert: { namespace: ns, createdBy: actor } },
    { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
  ).lean();

  invalidate(ns);
  return def;
}

async function listClasses() {
  return ClassDefinition.find().sort({ namespace: 1 }).lean();
}

async function getClassByNamespace(namespace) {
  return ClassDefinition.findOne({ namespace }).lean();
}

async function deleteClass(namespace) {
  const result = await ClassDefinition.deleteOne({ namespace });
  invalidate(namespace);
  return result.deletedCount > 0;
}

// Pure authorization decision — no I/O, so it is exhaustively unit-testable.
// Returns null when access is allowed, or an Error (with .status) to throw.
//
//   - isApiKey  → trusted internal call, never gated.
//   - no class  → unregistered namespace, no role check (migration-friendly).
//   - empty list→ no additional restriction beyond the route's baseline auth.
//   - non-empty → caller must be authenticated and hold one of the roles.
function decideAccess(def, operation, user, isApiKey = false) {
  if (isApiKey) return null;
  if (!def) return null;

  const allowed = def[OP_ROLE_FIELD[operation]] || [];
  if (allowed.length === 0) return null;

  if (!user) {
    return Object.assign(new Error(`Authentication required to ${operation} "${def.namespace}"`), { status: 401 });
  }
  if (!hasAnyRole(user, allowed)) {
    return Object.assign(
      new Error(`Role required to ${operation} "${def.namespace}": one of [${allowed.join(', ')}]`),
      { status: 403 }
    );
  }
  return null;
}

// Throws a 403 (or 401) error if the caller may not perform `operation` on
// `namespace`. Returns silently when access is allowed.
async function authorize({ namespace, operation, user, isApiKey = false }) {
  if (isApiKey) return;

  const def = await getClass(namespace);
  const denial = decideAccess(def, operation, user, isApiKey);
  if (denial) throw denial;
}

module.exports = {
  getClass,
  upsertClass,
  listClasses,
  getClassByNamespace,
  deleteClass,
  authorize,
  decideAccess,
  invalidate,
};
