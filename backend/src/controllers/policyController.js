const { Lab, MonitoringPolicy } = require('../models');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');
const { normalizeDeviceType, DEVICE_TYPES } = require('../utils/normalize');

/** Accepts either an array or a comma separated string from the form. */
function toList(value) {
  if (value === undefined) return undefined;
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
  return String(value)
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
}

/** Removes repeats that differ only by capital letters, keeping the first spelling. */
function dedupeIgnoringCase(list) {
  const seen = new Set();
  return list.filter((item) => {
    const key = item.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** GET /api/policies - the global default plus any lab overrides. */
exports.list = asyncHandler(async (req, res) => {
  const policies = await MonitoringPolicy.find()
    .populate('lab', 'code name')
    .populate('updatedBy', 'name role')
    .sort({ lab: 1 });

  // A lab policy whose lab no longer exists (populate returns null) is hidden; the global policy has no lab and is always kept.
  const stored = await MonitoringPolicy.find({}, 'lab').lean();
  const labPolicyIds = new Set(
    stored.filter((p) => p.lab).map((p) => String(p._id))
  );
  const visible = policies.filter((p) => !labPolicyIds.has(String(p._id)) || p.lab);

  res.json({ success: true, data: visible });
});

/** GET /api/policies/effective?lab=<id> - what actually applies to a lab. */
exports.effective = asyncHandler(async (req, res) => {
  const policy = await MonitoringPolicy.resolveFor(req.query.lab || null);
  res.json({ success: true, data: policy });
});

/**
 * PUT /api/policies - upsert the policy for a lab, or the global default when
 * no lab is given. Lecturers use this to set the minimum activity level.
 */
exports.upsert = asyncHandler(async (req, res) => {
  const labId = req.body.lab || null;

  if (labId) {
    const lab = await Lab.findById(labId);
    if (!lab) throw ApiError.badRequest('Lab not found');
  }

  const update = { updatedBy: req.user._id };
  const numeric = [
    'minActiveMinutes',
    'idleThresholdSeconds',
    'hardwareScanIntervalMinutes',
    'heartbeatTimeoutMinutes'
  ];

  for (const key of numeric) {
    if (req.body[key] !== undefined) {
      const value = Number(req.body[key]);
      if (Number.isNaN(value) || value < 0) {
        throw ApiError.badRequest(`${key} must be a positive number`);
      }
      update[key] = value;
    }
  }

  for (const key of ['requiredApps', 'blockedApps', 'blockedDomains']) {
    const list = toList(req.body[key]);
    if (list !== undefined) update[key] = dedupeIgnoringCase(list);
  }

  if (req.body.requiredHardware !== undefined) {
    const list = dedupeIgnoringCase((toList(req.body.requiredHardware) || []).map(normalizeDeviceType));
    const unknown = list.filter((type) => !DEVICE_TYPES.includes(type));
    if (unknown.length) {
      throw ApiError.badRequest(`Unknown hardware type: ${unknown.join(', ')}. Use: ${DEVICE_TYPES.join(', ')}`);
    }
    update.requiredHardware = list;
  }

  // Sensible limits, so a typo cannot disable monitoring or flag everyone.
  const limits = { idleThresholdSeconds: [30, 3600], heartbeatTimeoutMinutes: [1, 240], hardwareScanIntervalMinutes: [1, 120], minActiveMinutes: [0, 600] };
  for (const [key, [min, max]] of Object.entries(limits)) {
    if (update[key] !== undefined && (update[key] < min || update[key] > max)) {
      throw ApiError.badRequest(`${key} must be between ${min} and ${max}`);
    }
  }

  const policy = await MonitoringPolicy.findOneAndUpdate(
    { lab: labId },
    { $set: update, $setOnInsert: { lab: labId } },
    { new: true, upsert: true, setDefaultsOnInsert: true, runValidators: true }
  ).populate('lab', 'code name');

  res.json({ success: true, data: policy });
});

/** DELETE /api/policies/:id - drop a lab override so it falls back to global. */
exports.remove = asyncHandler(async (req, res) => {
  const policy = await MonitoringPolicy.findById(req.params.id);
  if (!policy) throw ApiError.notFound('Policy not found');

  if (policy.lab === null) {
    throw ApiError.badRequest('The global default policy cannot be deleted');
  }

  await policy.deleteOne();
  res.json({ success: true, message: 'Lab policy removed; the global default now applies' });
});
