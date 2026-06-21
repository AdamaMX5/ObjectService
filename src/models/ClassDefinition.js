const mongoose = require('mongoose');

// A "class" registers a collection (== namespace) and the roles required to
// read, create (write) and modify/delete (edit) objects in it. Stored in the
// reserved "_classes" collection and managed by admins only.
//
// Semantics (see middleware/classAcl + services/classService.authorize):
//   - No class registered for a namespace      → no role check (backwards compatible).
//   - Empty role list for an operation          → no additional restriction beyond
//                                                  that operation's baseline auth.
//   - Non-empty role list                       → caller must hold one of the roles.
//
// membershipField (optional) layers a per-object member check on top of the role
// ACL: a dot-path inside `data` naming an array of user ids (the JWT `sub`). When
// set, a non-admin JWT caller may read/edit an object only if their `sub` is in
// that array (admin role and API-key bypass; public objects stay readable). null
// / empty → role ACL only (backwards compatible). See services/classService.
const classDefinitionSchema = new mongoose.Schema(
  {
    namespace: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    readRoles: {
      type: [String],
      default: [],
    },
    writeRoles: {
      type: [String],
      default: [],
    },
    editRoles: {
      type: [String],
      default: [],
    },
    membershipField: {
      type: String,
      default: null,
      trim: true,
    },
    app: {
      type: String,
      default: null,
    },
    createdBy: {
      type: String,
      default: null,
    },
    updatedBy: {
      type: String,
      default: null,
    },
  },
  {
    timestamps: true,
    versionKey: false,
    collection: '_classes',
  }
);

module.exports = mongoose.model('ClassDefinition', classDefinitionSchema);
