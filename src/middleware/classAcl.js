const classService = require('../services/classService');

// Express middleware factory enforcing per-collection role ACL for object routes.
// Run it AFTER the auth middleware (optionalAuth / requireApiKeyOrAuth) so that
// req.user and req.isApiKeyAuth are populated.
//
//   operation: 'read' | 'write' | 'edit'
function enforceClassAcl(operation) {
  return async (req, res, next) => {
    try {
      await classService.authorize({
        namespace: req.params.collection,
        operation,
        user: req.user,
        isApiKey: req.isApiKeyAuth === true,
      });
      next();
    } catch (err) {
      next(err);
    }
  };
}

module.exports = { enforceClassAcl };
