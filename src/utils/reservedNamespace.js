// Reserved-namespace guard (issue #7).
//
// `_`-prefixed collection names are reserved for system collections
// (`_classes`, `_migrations`, ...), which live physically apart from the
// `objects` collection that ObjectDocument is bound to. There is no real data
// access risk today, but accepting `_`-prefixed namespaces from callers is
// confusing and invites accidental pollution, so they are rejected outright.
const RESERVED_PREFIX = '_';

function isReservedNamespace(namespace) {
  return typeof namespace === 'string' && namespace.startsWith(RESERVED_PREFIX);
}

function assertNotReserved(namespace) {
  if (isReservedNamespace(namespace)) {
    throw Object.assign(
      new Error(`Namespace "${namespace}" is reserved (the "_" prefix is reserved for system collections)`),
      { status: 400 }
    );
  }
}

module.exports = { RESERVED_PREFIX, isReservedNamespace, assertNotReserved };
