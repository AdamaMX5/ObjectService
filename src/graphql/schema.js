const typeDefs = `#graphql
  scalar JSON

  type ObjectDocument {
    id: ID!
    collectionName: String!
    data: JSON!
    """
    Foreign-key store — every key is covered by a wildcard index.
    Use refs for any field you join or filter on frequently.
    """
    refs: JSON!
    createdBy: String
    updatedBy: String
    createdAt: String!
    updatedAt: String!
    isPublic: Boolean!
    app: String
    tags: [String!]!
    """Soft-delete timestamp (issue #10). null = live; a timestamp = soft-deleted."""
    deletedAt: String
    deletedBy: String
  }

  type ObjectList {
    objects: [ObjectDocument!]!
    total: Int!
    page: Int!
    limit: Int!
    pages: Int!
  }

  type IndexInfo {
    name: String!
    key: JSON!
    unique: Boolean!
  }

  """
  Per-collection role ACL. Empty role list = no restriction beyond the
  operation's baseline auth; a missing class = no role check at all.
  """
  type ClassDefinition {
    namespace: String!
    readRoles: [String!]!
    writeRoles: [String!]!
    editRoles: [String!]!
    """
    Optional dot-path inside \`data\` naming an array of member user ids (JWT sub).
    When set, a non-admin JWT caller may read/edit an object only if their sub is
    in that array (admin role and API-key bypass; public objects stay readable).
    """
    membershipField: String
    app: String
    createdBy: String
    updatedBy: String
    createdAt: String
    updatedAt: String
  }

  type Query {
    """
    Get a single object by collection and ID.
    includeDeleted: also return soft-deleted objects (honored for admins only).
    """
    getObject(collection: String!, id: ID!, includeDeleted: Boolean): ObjectDocument

    """
    List objects in a collection.
    refs: JSON object whose keys are matched against the indexed refs field,
    e.g. { carId: "abc", userId: "xyz" } — always an indexed lookup.
    """
    listObjects(
      collection: String!
      page: Int
      limit: Int
      isPublic: Boolean
      app: String
      tags: [String]
      refs: JSON
      """Also include soft-deleted objects (honored for admins only)."""
      includeDeleted: Boolean
    ): ObjectList!

    """
    Search objects by matching data fields (equality).
    Keys are mapped to data.<key> — efficient only when a data index exists for that field.
    For FK lookups use listObjects with refs instead.
    """
    searchObjects(
      collection: String!
      query: JSON!
      page: Int
      limit: Int
      """Also include soft-deleted objects (honored for admins only)."""
      includeDeleted: Boolean
    ): ObjectList!

    """List all collection names. Requires authentication."""
    listCollections: [String!]!

    """List all MongoDB indexes on the ObjectDocument collection. Requires admin role."""
    listIndexes: [IndexInfo!]!

    """List all registered class/namespace ACL definitions. Requires admin role."""
    listClasses: [ClassDefinition!]!

    """Get a single class definition by namespace. Requires admin role."""
    getClass(namespace: String!): ClassDefinition
  }

  type Mutation {
    """Create a new object. Requires authentication."""
    createObject(
      collection: String!
      data: JSON!
      refs: JSON
      isPublic: Boolean
      app: String
      tags: [String]
    ): ObjectDocument!

    """Replace an existing object's fields. Requires authentication."""
    updateObject(
      id: ID!
      data: JSON
      refs: JSON
      isPublic: Boolean
      app: String
      tags: [String]
    ): ObjectDocument!

    """
    Partially update an object.
    merge=true (default): shallow-merges data and refs into existing values.
    merge=false: replaces data/refs entirely.
    Requires authentication.
    """
    patchObject(
      id: ID!
      data: JSON
      refs: JSON
      merge: Boolean
    ): ObjectDocument!

    """Soft-delete an object by ID (sets deletedAt; recoverable). Requires authentication."""
    deleteObject(id: ID!): Boolean!

    """Restore a soft-deleted object by ID. Requires the same edit ACL as delete."""
    restoreObject(id: ID!): ObjectDocument

    """Permanently delete an object by ID (irreversible). Requires admin role."""
    purgeObject(id: ID!): Boolean!

    """
    Create a compound index { collectionName, data.<field> } for efficient data queries.
    Supports dot-notation: field="address.city".
    Requires admin role.
    """
    createDataIndex(field: String!, unique: Boolean): String!

    """Drop an index by name. Requires admin role."""
    dropIndex(name: String!): Boolean!

    """
    Create or update a class/namespace ACL definition (upsert on namespace).
    Requires admin role.
    """
    setClass(
      namespace: String!
      readRoles: [String!]
      writeRoles: [String!]
      editRoles: [String!]
      membershipField: String
      app: String
    ): ClassDefinition!

    """Delete a class definition by namespace (namespace becomes ungated). Requires admin role."""
    deleteClass(namespace: String!): Boolean!
  }
`;

module.exports = { typeDefs };
