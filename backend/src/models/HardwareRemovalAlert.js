const mongoose = require('mongoose');
const { lowerEnum, normalizeDeviceType, compactRegNo } = require('../utils/normalize');

/**
 * Raised when a hardware scan finds a registered device no longer attached to
 * the PC it belongs to. Carries the PC, device, date and removal time the
 * proposal calls for, plus the admin review trail.
 */

