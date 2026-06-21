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
