const mongoose = require('mongoose');

const objectDocumentSchema = new mongoose.Schema(
  {
    collectionName: {
      type: String,
      required: true,
      trim: true,
    },
    data: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    // Dedicated foreign-key store — always indexed via wildcard index below.
    // Use refs instead of data for any field you filter/join on frequently.
    refs: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    createdBy: {
      type: String,
      default: null,
    },
    updatedBy: {
      type: String,
      default: null,
    },
    isPublic: {
      type: Boolean,
      default: false,
    },
    app: {
      type: String,
      default: null,
    },
    tags: {
      type: [String],
      default: [],
    },
    // Soft-delete marker (issue #10). null (or absent, for legacy docs) = live;
    // a timestamp = soft-deleted. Reads exclude soft-deleted docs by default.
    deletedAt: {
      type: Date,
      default: null,
    },
    deletedBy: {
      type: String,
      default: null,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

// --- Static indexes (always present) ---
objectDocumentSchema.index({ collectionName: 1, createdAt: -1 });
objectDocumentSchema.index({ collectionName: 1, isPublic: 1 });
objectDocumentSchema.index({ collectionName: 1, app: 1 });
objectDocumentSchema.index({ collectionName: 1, tags: 1 });
// Supports the default "live only" filter (deletedAt: null) on list/get/search.
objectDocumentSchema.index({ collectionName: 1, deletedAt: 1 });

// Wildcard index covers ALL keys under refs (carId, userId, …) automatically.
// MongoDB 7.0+ supports compound wildcard indexes; on older versions MongoDB
// combines this index with the collectionName index via index intersection.
objectDocumentSchema.index({ 'refs.$**': 1 });

// Bound to the existing "objects" collection so the modular app reads/writes the
// same physical collection the previous monolithic server.js used. NOTE: legacy
// documents were keyed on `type`/`appId`; this schema queries `collectionName`/`app`,
// so old docs remain stored but require a data migration to surface through the new API.
module.exports = mongoose.model('ObjectDocument', objectDocumentSchema, 'objects');
