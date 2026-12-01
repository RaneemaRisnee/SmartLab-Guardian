const mongoose = require('mongoose');
const { Computer, HardwareDevice, HardwareRemovalAlert } = require('../models');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');
const { getPagination, paginatedResponse } = require('../utils/pagination');
const { inventorySummary, computeGaps } = require('../services/hardwareService');
const { parseSheet, mapHardwareRows } = require('../services/excelService');
const { lowerEnum, normalizeDeviceType } = require('../utils/normalize');

/** GET /api/hardware - the inventory register. */
exports.list = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query, { defaultLimit: 50 });
  const filter = {};

  if (req.query.lab) filter.lab = req.query.lab;
  if (req.query.computer) filter.computer = req.query.computer;
  if (req.query.deviceType) filter.deviceType = req.query.deviceType;
  if (req.query.status) filter.status = req.query.status;
  if (req.query.condition) filter.condition = req.query.condition;
  if (req.query.search) {
    const rx = new RegExp(String(req.query.search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ hardwareId: rx }, { serialNumber: rx }, { model: rx }, { vendor: rx }];
  }

  const [items, total] = await Promise.all([
    HardwareDevice.find(filter)
      .populate('computer', 'pcNumber')
      .populate('lab', 'code name')
      .sort({ hardwareId: 1 })
      .skip(skip)
      .limit(limit),
    HardwareDevice.countDocuments(filter)
  ]);

  res.json({ success: true, data: paginatedResponse(items, total, { page, limit }) });
});

/** GET /api/hardware/summary - counts for the inventory cards. */
exports.summary = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.lab && mongoose.isValidObjectId(req.query.lab)) {
    filter.lab = new mongoose.Types.ObjectId(String(req.query.lab));
  }

  const [summary, openAlerts] = await Promise.all([
    inventorySummary(filter),
    HardwareRemovalAlert.countDocuments({ status: 'open' })
  ]);

  res.json({ success: true, data: { ...summary, openAlerts } });
});

/** GET /api/hardware/:id */
exports.getOne = asyncHandler(async (req, res) => {
  const device = await HardwareDevice.findById(req.params.id)
    .populate('computer', 'pcNumber hostname')
    .populate('lab', 'code name');
  if (!device) throw ApiError.notFound('Hardware device not found');

  const alerts = await HardwareRemovalAlert.find({ hardwareDevice: device._id })
    .sort({ removalTime: -1 })
    .limit(20);

  res.json({ success: true, data: { device, alerts } });
});

/**
 * POST /api/hardware - register a device. Attaching it to a PC also copies
 * that PC's lab onto the device, so inventory can be filtered by lab without
 * a second lookup.
 */
exports.create = asyncHandler(async (req, res) => {
  const payload = { ...req.body };
  let pcNumber;

  if (payload.computer) {
    const computer = await Computer.findById(payload.computer);
    if (!computer) throw ApiError.badRequest('Computer not found');
    payload.lab = computer.lab;
    pcNumber = computer.pcNumber;
    if (!payload.status) payload.status = 'connected';
  } else {
    payload.computer = null;
  }

  // Leaving the ID blank is fine: one is made from the PC number and device type.
  if (!payload.hardwareId || !String(payload.hardwareId).trim()) {
    if (!payload.deviceType) throw ApiError.badRequest('Choose a device type');
    payload.hardwareId = await generateHardwareId(pcNumber, normalizeDeviceType(payload.deviceType));
  }

  const device = await HardwareDevice.create(payload);
  res.status(201).json({ success: true, data: device });
});

/** PUT /api/hardware/:id */
exports.update = asyncHandler(async (req, res) => {
  const device = await HardwareDevice.findById(req.params.id);
  if (!device) throw ApiError.notFound('Hardware device not found');

  const payload = { ...req.body };

  if (payload.computer) {
    const computer = await Computer.findById(payload.computer);
    if (!computer) throw ApiError.badRequest('Computer not found');
    payload.lab = computer.lab;
  } else if (payload.computer === null || payload.computer === '') {
    payload.computer = null;
    payload.lab = null;
  }

  Object.assign(device, payload);
  await device.save();

  res.json({ success: true, data: device });
});

/** DELETE /api/hardware/:id - also clears the alert history for that device. */
exports.remove = asyncHandler(async (req, res) => {
  const device = await HardwareDevice.findById(req.params.id);
  if (!device) throw ApiError.notFound('Hardware device not found');

  await HardwareRemovalAlert.deleteMany({ hardwareDevice: device._id });
  await device.deleteOne();

  res.json({ success: true, message: 'Hardware device and its alerts deleted' });
});

/** GET /api/hardware/gaps?lab=<id> - PCs that are missing a required device. */
exports.gaps = asyncHandler(async (req, res) => {
  const labId = req.query.lab && mongoose.isValidObjectId(req.query.lab) ? req.query.lab : null;
  res.json({ success: true, data: await computeGaps(labId) });
});

const TYPE_CODE = { 'system-unit': 'SYS', storage: 'STO', keyboard: 'KEY', mouse: 'MOU', monitor: 'MON' };

/** HW-<PC>-<TYPE>, with -2, -3 ... added when that id is already taken. */
async function generateHardwareId(pcNumber, deviceType) {
  const base = `HW-${pcNumber || 'STORE'}-${TYPE_CODE[deviceType] || String(deviceType).slice(0, 3).toUpperCase()}`;
  for (let n = 1; n <= 99; n += 1) {
    const candidate = n === 1 ? base : `${base}-${n}`;
    if (!(await HardwareDevice.exists({ hardwareId: candidate }))) return candidate;
  }
  throw ApiError.conflict('Could not generate a free hardware ID; enter one manually');
}

/**
 * POST /api/hardware/import - bulk register devices from a spreadsheet.
 * Columns (any capitalisation): PC Number, Device Type, Vendor, Model, Serial Number,
 * Condition, Status, Hardware ID. A missing Hardware ID is generated from the PC and type.
 */
exports.importFromExcel = asyncHandler(async (req, res) => {
  if (!req.file) throw ApiError.badRequest('Upload an .xlsx, .xls or .csv file in the "file" field');

  const rows = await parseSheet(req.file.buffer, req.file.originalname);
  const { valid, errors } = mapHardwareRows(rows);

  let created = 0;
  let updated = 0;
  const computers = new Map();

  for (const row of valid) {
    try {
      let computer = null;
      if (row.pcNumber) {
        if (!computers.has(row.pcNumber)) computers.set(row.pcNumber, await Computer.findOne({ pcNumber: row.pcNumber }));
        computer = computers.get(row.pcNumber);
        if (!computer) {
          errors.push({ row: row.row, message: `PC "${row.pcNumber}" is not registered yet. Add it under Labs & Computers first.` });
          continue;
        }
      }

      const fields = {
        deviceType: row.deviceType,
        computer: computer?._id || null,
        lab: computer?.lab || null,
        vendor: row.vendor,
        model: row.model,
        serialNumber: row.serialNumber,
        location: row.location || computer?.pcNumber,
        condition: row.condition ? lowerEnum(String(row.condition)) : undefined,
        status: row.status ? lowerEnum(String(row.status)) : computer ? 'connected' : 'in-store'
      };
      Object.keys(fields).forEach((key) => fields[key] === undefined && delete fields[key]);

      let device = null;
      if (row.hardwareId) {
        device = await HardwareDevice.findOne({ hardwareId: String(row.hardwareId).trim().toUpperCase() });
      }

      if (!device && !row.hardwareId) {
        const base = `HW-${row.pcNumber || 'STORE'}-${TYPE_CODE[row.deviceType] || row.deviceType.slice(0, 3).toUpperCase()}`;
        for (let n = 1; n <= 50 && !device; n += 1) {
          const candidate = n === 1 ? base : `${base}-${n}`;
          const found = await HardwareDevice.findOne({ hardwareId: candidate });
          if (!found) {
            row.hardwareId = candidate;
            break;
          }
          // The same device listed again updates itself instead of creating a copy.
          if (String(found.computer || '') === String(computer?._id || '') && (found.serialNumber || '').toLowerCase() === (row.serialNumber || '').toLowerCase()) {
            device = found;
          }
        }
      }

      if (device) {
        device.set(fields);
        await device.save();
        updated += 1;
      } else {
        await HardwareDevice.create({ ...fields, hardwareId: String(row.hardwareId).trim() });
        created += 1;
      }
    } catch (error) {
      const message = error.errors ? Object.values(error.errors).map((e) => e.message).join('; ') : error.message;
      errors.push({ row: row.row, message });
    }
  }

  res.json({
    success: true,
    data: { totalRows: rows.length, created, updated, skipped: errors.length, errors }
  });
});
