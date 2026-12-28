const {
  AttendanceRecord,
  Computer,
  ExamSession,
  HardwareDevice,
  HardwareRemovalAlert,
  Lab,
  LoginSession,
  Student
} = require('../models');
const asyncHandler = require('../utils/asyncHandler');
const { startOfDay, endOfDay, toMinutes } = require('../utils/dates');

// Group days in the server's own time zone so a morning session in Colombo is not counted on the previous UTC day.
const SERVER_TIMEZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

/** The seven calendar days starting at `start`, as YYYY-MM-DD, so quiet days still appear on the chart. */
function last7Days(start) {
  return Array.from({ length: 7 }, (_, i) => {
    const day = new Date(start.getTime() + i * 86400000);
    const pad = (n) => String(n).padStart(2, '0');
    return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
  });
}

/**
 * GET /api/dashboard/overview
 * One call that fills the whole landing screen, so the dashboard does not fan
 * out into a dozen requests on every refresh.
 */
exports.overview = asyncHandler(async (req, res) => {
  const today = { $gte: startOfDay(), $lte: endOfDay() };

  const [
    labs,
    computerStatus,
    activeSessions,
    todaySessions,
    flaggedToday,
    openAlerts,
    criticalAlerts,
    students,
    hardwareTotal,
    missingHardware,
    upcomingExams
  ] = await Promise.all([
    Lab.countDocuments({ isActive: true }),
    Computer.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
    LoginSession.countDocuments({ status: 'active' }),
    LoginSession.countDocuments({ loginTime: today }),
    LoginSession.countDocuments({ loginTime: today, flagged: true }),
    HardwareRemovalAlert.countDocuments({ status: 'open' }),
    HardwareRemovalAlert.countDocuments({ status: 'open', severity: 'high' }),
    Student.countDocuments({ isActive: true }),
    HardwareDevice.countDocuments({ status: { $ne: 'retired' } }),
    HardwareDevice.countDocuments({ status: 'missing' }),
    ExamSession.countDocuments({ status: { $in: ['scheduled', 'active'] } })
  ]);

  const statusMap = computerStatus.reduce((acc, r) => ({ ...acc, [r._id]: r.count }), {});
  const totalComputers = Object.values(statusMap).reduce((a, b) => a + b, 0);

  const [recentFlagged, recentAlerts, liveSessions, attendanceToday] = await Promise.all([
    LoginSession.find({ flagged: true, loginTime: today })
      .populate('student', 'regNo name')
      .populate('computer', 'pcNumber')
      .populate('lab', 'code')
      .sort({ riskScore: -1, loginTime: -1 })
      .limit(8),
    HardwareRemovalAlert.find({ status: 'open' })
      .populate('computer', 'pcNumber')
      .populate('hardwareDevice', 'hardwareId deviceType model')
      .sort({ removalTime: -1 })
      .limit(8),
    LoginSession.find({ status: 'active' })
      .populate('student', 'regNo name')
      .populate('computer', 'pcNumber')
      .populate('lab', 'code name')
      .sort({ loginTime: -1 })
      .limit(10),
    AttendanceRecord.aggregate([
      { $match: { date: today } },
      { $group: { _id: '$status', count: { $sum: 1 } } }
    ])
  ]);

  // Usage over the last 7 days, for the trend strip.
  const weekStart = startOfDay(new Date(Date.now() - 6 * 86400000));
  const weekly = await LoginSession.aggregate([
    { $match: { loginTime: { $gte: weekStart } } },
    {
      $group: {
        _id: { $dateToString: { format: '%Y-%m-%d', date: '$loginTime', timezone: SERVER_TIMEZONE } },
        sessions: { $sum: 1 },
        flagged: { $sum: { $cond: ['$flagged', 1, 0] } },
        activeSeconds: { $sum: '$activeSeconds' }
      }
    },
    { $sort: { _id: 1 } }
  ]);

  // Per-lab occupancy: how many of each lab's PCs are online / in use.
  const [labComputers, hardwareStatus, recentLogins] = await Promise.all([
    Computer.aggregate([
      { $group: { _id: { lab: '$lab', status: '$status' }, count: { $sum: 1 } } }
    ]),
    HardwareDevice.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
    LoginSession.find({})
      .populate('student', 'name')
      .populate('computer', 'pcNumber')
      .sort({ loginTime: -1 })
      .limit(8)
      .lean()
  ]);

  const labDocs = await Lab.find({ isActive: true }).select('code name').sort({ code: 1 }).lean();
  const labOccupancy = labDocs.map((lab) => {
    const rows = labComputers.filter((r) => String(r._id.lab) === String(lab._id));
    const count = (status) => rows.filter((r) => r._id.status === status).reduce((a, r) => a + r.count, 0);
    const total = rows.reduce((a, r) => a + r.count, 0);
    return {
      _id: lab._id,
      code: lab.code,
      name: lab.name,
      total,
      inUse: count('in-use'),
      available: count('available'),
      offline: count('offline'),
      maintenance: count('maintenance')
    };
  });

  // One merged "what just happened" list from sign-ins and hardware alerts.
  const activity = [
    ...recentLogins.map((l) => ({
      type: l.flagged ? 'flagged' : 'login',
      time: l.loginTime,
      title: `${l.student?.name || 'A student'} signed in`,
      detail: l.computer?.pcNumber || ''
    })),
    ...recentAlerts.map((a) => ({
      type: 'alert',
      time: a.removalTime,
      title: `${a.hardwareDevice?.deviceType || a.deviceType || 'Device'} removed`,
      detail: a.computer?.pcNumber || ''
    }))
  ]
    .filter((e) => e.time)
    .sort((a, b) => new Date(b.time) - new Date(a.time))
    .slice(0, 8);

  res.json({
    success: true,
    data: {
      labOccupancy,
      hardwareStatus: hardwareStatus.reduce((acc, r) => ({ ...acc, [r._id]: r.count }), {}),
      activity,
      stats: {
        labs,
        totalComputers,
        computersInUse: statusMap['in-use'] || 0,
        computersAvailable: statusMap.available || 0,
        computersOffline: statusMap.offline || 0,
        computersMaintenance: statusMap.maintenance || 0,
        activeSessions,
        todaySessions,
        flaggedToday,
        openAlerts,
        criticalAlerts,
        students,
        hardwareTotal,
        missingHardware,
        upcomingExams
      },
      attendanceToday: attendanceToday.reduce((acc, r) => ({ ...acc, [r._id]: r.count }), {}),
      weekly: last7Days(weekStart).map((date) => {
        const d = weekly.find((w) => w._id === date);
        return {
          date,
          sessions: d?.sessions || 0,
          flagged: d?.flagged || 0,
          activeMinutes: toMinutes(d?.activeSeconds || 0)
        };
      }),
      recentFlagged,
      recentAlerts,
      liveSessions
    }
  });
});
