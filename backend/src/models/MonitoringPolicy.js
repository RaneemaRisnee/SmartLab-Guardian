const mongoose = require('mongoose');

/**
 * The "minimum activity level" a lecturer sets for students, plus the blocked
 * lists the flagging rules check against. A policy with `lab: null` is the
 * global default used by any lab without its own policy.
 */
const DEFAULT_REQUIRED_HARDWARE = ['system-unit', 'monitor', 'keyboard', 'mouse'];

const monitoringPolicySchema = new mongoose.Schema(
  {
    lab: { type: mongoose.Schema.Types.ObjectId, ref: 'Lab', default: null, unique: true },
    minActiveMinutes: { type: Number, default: 30, min: 0 },
    idleThresholdSeconds: { type: Number, default: 300, min: 30 },
    requiredApps: [{ type: String, trim: true }],
    blockedApps: [{ type: String, trim: true }],
    blockedDomains: [{ type: String, trim: true, lowercase: true }],
    // Every PC is expected to have these devices registered; a PC missing one gets a warning.
    // Left unset on a lab policy means "use the global list" (see resolveFor).
    requiredHardware: {
      type: [{ type: String, trim: true, lowercase: true }],
      default: undefined
    },
    hardwareScanIntervalMinutes: { type: Number, default: 5, min: 1 },
    heartbeatTimeoutMinutes: { type: Number, default: 10, min: 1 },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
  },
  { timestamps: true }
);

/**
 * Resolves the policy that applies to a lab, falling back to the global
 * default, and finally to in-code defaults if the collection is still empty.
 */
monitoringPolicySchema.statics.resolveFor = async function resolveFor(labId) {
  const [labPolicy, globalPolicy] = await Promise.all([
    labId ? this.findOne({ lab: labId }) : null,
    this.findOne({ lab: null })
  ]);

  const base = labPolicy || globalPolicy;
  if (base) {
    // A lab policy that does not list its own required hardware inherits the global list.
    const plain = base.toObject();
    plain.requiredHardware = labPolicy?.requiredHardware ?? globalPolicy?.requiredHardware ?? DEFAULT_REQUIRED_HARDWARE;
    return plain;
  }

  return (
    {
      minActiveMinutes: 30,
      idleThresholdSeconds: 300,
      requiredApps: [],
      blockedApps: [],
      blockedDomains: [],
      requiredHardware: ['system-unit', 'monitor', 'keyboard', 'mouse'],
      hardwareScanIntervalMinutes: 5,
      heartbeatTimeoutMinutes: 10
    }
  );
};

module.exports = mongoose.model('MonitoringPolicy', monitoringPolicySchema);
