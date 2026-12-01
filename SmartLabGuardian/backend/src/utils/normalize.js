/**
 * Small helpers that make text input forgiving: capital letters, extra spaces
 * and common spellings should never make a valid value fail.
 */

/** "In Store", "in_store" and " IN-STORE " all become "in-store". */
function lowerEnum(value) {
  if (typeof value !== 'string') return value;
  return value.trim().toLowerCase().replace(/[\s_]+/g, '-');
}

const DEVICE_TYPE_ALIASES = {
  keyboard: 'keyboard',
  keyboards: 'keyboard',
  mouse: 'mouse',
  mice: 'mouse',
  monitor: 'monitor',
  display: 'monitor',
  screen: 'monitor',
  lcd: 'monitor',
  'system-unit': 'system-unit',
  systemunit: 'system-unit',
  system: 'system-unit',
  cpu: 'system-unit',
  tower: 'system-unit',
  desktop: 'system-unit',
  computer: 'system-unit',
  pc: 'system-unit',
  storage: 'storage',
  usb: 'storage',
  'usb-drive': 'storage',
  'usb-pendrive': 'storage',
  'usb-storage': 'storage',
  pendrive: 'storage',
  'pen-drive': 'storage',
  'flash-drive': 'storage',
  'thumb-drive': 'storage',
  headset: 'headset',
  headphones: 'headset',
  webcam: 'webcam',
  camera: 'webcam',
  ups: 'ups',
  other: 'other'
};

/** Maps any reasonable spelling of a device type to the stored value. Unknown text is left as it is so validation can report it. */
function normalizeDeviceType(value) {
  if (typeof value !== 'string') return value;
  const key = lowerEnum(value);
  return DEVICE_TYPE_ALIASES[key] || key;
}

/** Registration numbers ignore case and any spaces: "2022 / ict / 36" -> "2022/ICT/36". */
function compactRegNo(value) {
  if (typeof value !== 'string') return value;
  return value.replace(/\s+/g, '').toUpperCase();
}

const DEVICE_TYPES = ['keyboard', 'mouse', 'monitor', 'system-unit', 'storage', 'headset', 'webcam', 'ups', 'other'];

module.exports = { lowerEnum, normalizeDeviceType, compactRegNo, DEVICE_TYPES };
