const ObjectDocument = require('../models/ObjectDocument');
const { notDeletedFilter } = require('../utils/softDelete');

// Names of indexes that must never be dropped
const PROTECTED_INDEXES = new Set(['_id_']);

async function getObject(collection, id, { includeDeleted = false } = {}) {
  return ObjectDocument.findOne({ _id: id, collectionName: collection, ...notDeletedFilter(includeDeleted) });
}

// Lookup by id only — used to resolve a document's namespace for ACL checks
// on mutations that address an object by id alone (update/patch/delete/restore).
async function getObjectById(id, { includeDeleted = false } = {}) {
  return ObjectDocument.findOne({ _id: id, ...notDeletedFilter(includeDeleted) });
}

async function listObjects(collection, { page = 1, limit = 20, isPublic, app, tags, refs, extraFilter, includeDeleted = false } = {}) {
  const filter = { collectionName: collection, ...notDeletedFilter(includeDeleted) };
  if (isPublic !== undefined) filter.isPublic = isPublic;
  if (app) filter.app = app;
  if (tags?.length) filter.tags = { $all: tags };
  // refs filters hit the wildcard index on refs.$**
  if (refs && Object.keys(refs).length) {
    for (const [key, value] of Object.entries(refs)) {
      filter[`refs.${key}`] = value;
    }
  }
  // Additive ACL fragment (e.g. membership $or) merged from the caller — see
  // classService.membershipFilterFor. Restricts, never widens, the result set.
  if (extraFilter && typeof extraFilter === 'object') Object.assign(filter, extraFilter);

  const skip = (page - 1) * limit;
  const [objects, total] = await Promise.all([
    ObjectDocument.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    ObjectDocument.countDocuments(filter),
  ]);

  return { objects, total, page, limit, pages: Math.ceil(total / limit) };
}

// Searches data fields with equality filters.
// For indexed lookups on foreign keys use listObjects with refs instead.
async function searchObjects(collection, query, { page = 1, limit = 20, isPublicOnly = false, extraFilter, includeDeleted = false } = {}) {
  const filter = { collectionName: collection, ...notDeletedFilter(includeDeleted) };
  if (isPublicOnly) filter.isPublic = true;

  for (const [key, value] of Object.entries(query)) {
    filter[`data.${key}`] = value;
  }
  // Additive membership ACL fragment (see classService.membershipFilterFor).
  if (extraFilter && typeof extraFilter === 'object') Object.assign(filter, extraFilter);

  const skip = (page - 1) * limit;
  const [objects, total] = await Promise.all([
    ObjectDocument.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    ObjectDocument.countDocuments(filter),
  ]);

  return { objects, total, page, limit, pages: Math.ceil(total / limit) };
}

async function createObject(collection, { data, refs = {}, isPublic = false, app, tags = [], createdBy }) {
  const doc = new ObjectDocument({
    collectionName: collection,
    data,
    refs,
    isPublic,
    app,
    tags,
    createdBy,
    updatedBy: createdBy,
  });
  return doc.save();
}

// All mutate-by-id operations are scoped by collectionName so the URL namespace
// must match the object's real collection. This keeps the per-collection ACL
// (checked against the URL namespace) sound — an object in a protected collection
// cannot be edited/deleted by addressing it through a different, unprotected one.
async function updateObject(collection, id, { data, refs, isPublic, app, tags, updatedBy }) {
  const set = { updatedBy };
  if (data !== undefined) set.data = data;
  if (refs !== undefined) set.refs = refs;
  if (isPublic !== undefined) set.isPublic = isPublic;
  if (app !== undefined) set.app = app;
  if (tags !== undefined) set.tags = tags;

  return ObjectDocument.findOneAndUpdate(
    { _id: id, collectionName: collection },
    { $set: set },
    { new: true, runValidators: true }
  );
}

async function patchObject(collection, id, { data, refs, merge = true, updatedBy }) {
  const doc = await ObjectDocument.findOne({ _id: id, collectionName: collection });
  if (!doc) return null;

  if (data !== undefined) {
    doc.data = merge ? { ...doc.data, ...data } : data;
  }
  if (refs !== undefined) {
    doc.refs = merge ? { ...doc.refs, ...refs } : refs;
  }
  doc.updatedBy = updatedBy;
  return doc.save();
}

// Soft-delete: stamps deletedAt/deletedBy instead of removing the document, so it
// can be restored later (issue #10). The `deletedAt: null` guard makes this a no-op
// on an already-deleted doc (→ returns false → route answers 404). Live docs and
// legacy docs (field absent) both match `deletedAt: null`.
async function deleteObject(collection, id, { deletedBy = null } = {}) {
  const now = new Date();
  const result = await ObjectDocument.findOneAndUpdate(
    { _id: id, collectionName: collection, deletedAt: null },
    { $set: { deletedAt: now, deletedBy, updatedBy: deletedBy } },
    { new: true }
  );
  return !!result;
}

// Undelete: clears the soft-delete marker. Only matches a currently-deleted doc,
// so restoring a live/unknown object returns null (→ route answers 404).
async function restoreObject(collection, id, { updatedBy = null } = {}) {
  return ObjectDocument.findOneAndUpdate(
    { _id: id, collectionName: collection, deletedAt: { $ne: null } },
    { $set: { deletedAt: null, deletedBy: null, updatedBy } },
    { new: true }
  );
}

// Hard delete — permanently removes the document (admin/internal only). Used for
// purging soft-deleted objects. Matches regardless of soft-delete state.
async function purgeObject(collection, id) {
  const result = await ObjectDocument.findOneAndDelete({ _id: id, collectionName: collection });
  return !!result;
}

async function listCollections() {
  return ObjectDocument.distinct('collectionName');
}

async function dropCollection(collectionName) {
  const result = await ObjectDocument.deleteMany({ collectionName });
  return result.deletedCount;
}

// --- Index management ---

async function listIndexes() {
  const indexes = await ObjectDocument.collection.indexes();
  return indexes.map(({ name, key, unique }) => ({ name, key, unique: unique ?? false }));
}

// Creates a compound index { collectionName: 1, "data.<field>": 1 } for efficient data queries.
// field supports dot-notation, e.g. "address.city"
async function createDataIndex(field, { unique = false } = {}) {
  const keyPath = `data.${field}`;
  const safeName = `data_${field.replace(/\./g, '_')}_1`;

  await ObjectDocument.collection.createIndex(
    { collectionName: 1, [keyPath]: 1 },
    { name: safeName, background: true, sparse: true, unique }
  );
  return safeName;
}

async function dropIndex(name) {
  if (PROTECTED_INDEXES.has(name)) {
    throw Object.assign(new Error(`Index "${name}" is protected and cannot be dropped`), { status: 400 });
  }
  await ObjectDocument.collection.dropIndex(name);
  return true;
}

module.exports = {
  getObject,
  getObjectById,
  listObjects,
  searchObjects,
  createObject,
  updateObject,
  patchObject,
  deleteObject,
  restoreObject,
  purgeObject,
  listCollections,
  dropCollection,
  listIndexes,
  createDataIndex,
  dropIndex,
};
