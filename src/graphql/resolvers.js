const { GraphQLScalarType, Kind } = require('graphql');
const svc = require('../services/objectService');
const classSvc = require('../services/classService');
const { isAdmin } = require('../utils/roles');
const { assertNotReserved } = require('../utils/reservedNamespace');

function parseLiteral(ast) {
  switch (ast.kind) {
    case Kind.STRING:  return ast.value;
    case Kind.INT:     return parseInt(ast.value, 10);
    case Kind.FLOAT:   return parseFloat(ast.value);
    case Kind.BOOLEAN: return ast.value;
    case Kind.NULL:    return null;
    case Kind.LIST:    return ast.values.map(parseLiteral);
    case Kind.OBJECT:
      return ast.fields.reduce((obj, field) => {
        obj[field.name.value] = parseLiteral(field.value);
        return obj;
      }, {});
    default: return null;
  }
}

const JSONScalar = new GraphQLScalarType({
  name: 'JSON',
  description: 'Arbitrary JSON value',
  serialize:   (value) => value,
  parseValue:  (value) => value,
  parseLiteral,
});

function requireUser(user) {
  if (!user) throw new Error('Authentication required');
}

function requireAdminUser(user) {
  requireUser(user);
  if (!isAdmin(user)) throw new Error('Admin role required');
}

const resolvers = {
  JSON: JSONScalar,

  Query: {
    getObject: async (_, { collection, id, includeDeleted = false }, { user }) => {
      assertNotReserved(collection);
      await classSvc.authorize({ namespace: collection, operation: 'read', user });
      // includeDeleted is a privileged view; the GraphQL context has no API-key
      // notion, so it is honored for admins only (issue #10).
      const doc = await svc.getObject(collection, id, { includeDeleted: includeDeleted && isAdmin(user) });
      if (!doc) return null;
      if (!doc.isPublic && !user) throw new Error('Authentication required to access private objects');
      // Per-object membership ACL (no-op unless the class defines membershipField).
      await classSvc.authorizeObject({ namespace: collection, operation: 'read', user, doc });
      return doc;
    },

    listObjects: async (_, { collection, page = 1, limit = 20, isPublic, app, tags, refs, includeDeleted = false }, { user }) => {
      assertNotReserved(collection);
      await classSvc.authorize({ namespace: collection, operation: 'read', user });
      const filter = {};
      if (!user) {
        filter.isPublic = true;
      } else if (isPublic !== undefined) {
        filter.isPublic = isPublic;
      }
      if (app) filter.app = app;
      if (tags?.length) filter.tags = tags;
      if (refs) filter.refs = refs;

      const extraFilter = await classSvc.membershipFilterFor({ namespace: collection, user });
      return svc.listObjects(collection, {
        page,
        limit: Math.min(limit, 100),
        ...filter,
        extraFilter,
        includeDeleted: includeDeleted && isAdmin(user),
      });
    },

    searchObjects: async (_, { collection, query, page = 1, limit = 20, includeDeleted = false }, { user }) => {
      assertNotReserved(collection);
      await classSvc.authorize({ namespace: collection, operation: 'read', user });
      const extraFilter = await classSvc.membershipFilterFor({ namespace: collection, user });
      return svc.searchObjects(collection, query, {
        page,
        limit: Math.min(limit, 100),
        isPublicOnly: !user,
        extraFilter,
        includeDeleted: includeDeleted && isAdmin(user),
      });
    },

    listCollections: async (_, __, { user }) => {
      requireUser(user);
      return svc.listCollections();
    },

    listIndexes: async (_, __, { user }) => {
      requireAdminUser(user);
      return svc.listIndexes();
    },

    listClasses: async (_, __, { user }) => {
      requireAdminUser(user);
      return classSvc.listClasses();
    },

    getClass: async (_, { namespace }, { user }) => {
      requireAdminUser(user);
      return classSvc.getClassByNamespace(namespace);
    },
  },

  Mutation: {
    createObject: async (_, { collection, data, refs, isPublic = false, app, tags = [] }, { user }) => {
      requireUser(user);
      assertNotReserved(collection);
      await classSvc.authorize({ namespace: collection, operation: 'write', user });
      return svc.createObject(collection, { data, refs, isPublic, app, tags, createdBy: user.sub });
    },

    updateObject: async (_, { id, data, refs, isPublic, app, tags }, { user }) => {
      requireUser(user);
      const existing = await svc.getObjectById(id);
      if (!existing) throw new Error('Object not found');
      await classSvc.authorizeObject({ namespace: existing.collectionName, operation: 'edit', user, doc: existing });
      const doc = await svc.updateObject(existing.collectionName, id, { data, refs, isPublic, app, tags, updatedBy: user.sub });
      return doc;
    },

    patchObject: async (_, { id, data, refs, merge = true }, { user }) => {
      requireUser(user);
      if (!data && !refs) throw new Error('"data" or "refs" is required');
      const existing = await svc.getObjectById(id);
      if (!existing) throw new Error('Object not found');
      await classSvc.authorizeObject({ namespace: existing.collectionName, operation: 'edit', user, doc: existing });
      const doc = await svc.patchObject(existing.collectionName, id, { data, refs, merge, updatedBy: user.sub });
      return doc;
    },

    deleteObject: async (_, { id }, { user }) => {
      requireUser(user);
      const existing = await svc.getObjectById(id);
      if (!existing) return false;
      await classSvc.authorizeObject({ namespace: existing.collectionName, operation: 'edit', user, doc: existing });
      return svc.deleteObject(existing.collectionName, id, { deletedBy: user.sub });
    },

    restoreObject: async (_, { id }, { user }) => {
      requireUser(user);
      // Load the (possibly deleted) doc so membership can still be checked against it.
      const existing = await svc.getObjectById(id, { includeDeleted: true });
      if (!existing) throw new Error('Object not found');
      await classSvc.authorizeObject({ namespace: existing.collectionName, operation: 'edit', user, doc: existing });
      return svc.restoreObject(existing.collectionName, id, { updatedBy: user.sub });
    },

    purgeObject: async (_, { id }, { user }) => {
      requireAdminUser(user);
      const existing = await svc.getObjectById(id, { includeDeleted: true });
      if (!existing) return false;
      return svc.purgeObject(existing.collectionName, id);
    },

    createDataIndex: async (_, { field, unique = false }, { user }) => {
      requireAdminUser(user);
      return svc.createDataIndex(field, { unique });
    },

    dropIndex: async (_, { name }, { user }) => {
      requireAdminUser(user);
      return svc.dropIndex(name);
    },

    setClass: async (_, { namespace, readRoles, writeRoles, editRoles, membershipField, app }, { user }) => {
      requireAdminUser(user);
      return classSvc.upsertClass(namespace, { readRoles, writeRoles, editRoles, membershipField, app }, user.sub);
    },

    deleteClass: async (_, { namespace }, { user }) => {
      requireAdminUser(user);
      return classSvc.deleteClass(namespace);
    },
  },
};

module.exports = { resolvers };
