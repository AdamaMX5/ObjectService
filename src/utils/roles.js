// Centralized, case-insensitive role matching.
//
// The AuthService role casing (e.g. "ADMIN", see AuthService.md) has historically
// differed from the lowercase literals used in this codebase. A case-sensitive
// check would silently 403 every admin request. Comparing case-insensitively in
// one place keeps the whole service consistent regardless of the casing the JWT
// actually carries. See issue #2.
const ADMIN_ROLE = 'admin';

function rolesOf(user) {
  return Array.isArray(user?.roles) ? user.roles : [];
}

// True if the user holds `role` (case-insensitive).
function hasRole(user, role) {
  const target = String(role).toLowerCase();
  return rolesOf(user).some((r) => String(r).toLowerCase() === target);
}

// True if any of the user's roles matches any name in `allowedRoles` (case-insensitive).
function hasAnyRole(user, allowedRoles) {
  if (!allowedRoles || allowedRoles.length === 0) return false;
  const allowed = new Set(allowedRoles.map((r) => String(r).toLowerCase()));
  return rolesOf(user).some((r) => allowed.has(String(r).toLowerCase()));
}

function isAdmin(user) {
  return hasRole(user, ADMIN_ROLE);
}

module.exports = { ADMIN_ROLE, rolesOf, hasRole, hasAnyRole, isAdmin };
