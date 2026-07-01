// Soft-delete policy helpers (issue #10).
//
// A document is soft-deleted when `deletedAt` holds a real timestamp. Live docs,
// restored docs, and legacy docs written before this feature have `deletedAt: null`
// (or the field absent). Reads exclude soft-deleted docs by default; a privileged
// caller may opt in via `includeDeleted`.
const { isAdmin } = require('./roles');

// Mongo fragment selecting only live (non-deleted) documents. `{ deletedAt: null }`
// also matches documents where the field is absent, so legacy docs count as live.
const LIVE_FILTER = { deletedAt: null };

// Returns the filter fragment to merge into a query: nothing when deleted docs are
// included, otherwise the live-only constraint.
function notDeletedFilter(includeDeleted) {
  return includeDeleted ? {} : { ...LIVE_FILTER };
}

// Seeing soft-deleted objects is a privileged view: only trusted internal callers
// (API-key) or admins may opt in. Everyone else always gets the live set.
function canIncludeDeleted({ user, isApiKey = false } = {}) {
  return isApiKey === true || isAdmin(user);
}

// Resolves the effective includeDeleted flag: honored only when both requested AND
// the caller is allowed to see deleted objects.
function resolveIncludeDeleted(requested, { user, isApiKey = false } = {}) {
  return requested === true && canIncludeDeleted({ user, isApiKey });
}

module.exports = { LIVE_FILTER, notDeletedFilter, canIncludeDeleted, resolveIncludeDeleted };
