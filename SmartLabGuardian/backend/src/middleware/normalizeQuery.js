const { lowerEnum, normalizeDeviceType } = require('../utils/normalize');

// Filters whose values come from a fixed list. Ids and free-text searches are left alone.
const ENUM_KEYS = ['status', 'severity', 'condition', 'role', 'type', 'examType', 'sessionType', 'strategy', 'signInStatus'];

/**
 * Makes list filters ignore capital letters, so /alerts?status=OPEN finds the
 * same records as /alerts?status=open.
 */
module.exports = function normalizeQuery(req, res, next) {
  for (const key of ENUM_KEYS) {
    if (typeof req.query[key] === 'string') req.query[key] = lowerEnum(req.query[key]);
  }
  if (typeof req.query.deviceType === 'string') req.query.deviceType = normalizeDeviceType(req.query.deviceType);
  next();
};
