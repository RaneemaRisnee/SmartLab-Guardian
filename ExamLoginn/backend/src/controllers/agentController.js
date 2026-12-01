const {
  Computer,
  ExamAssignment,
  ExamSession,
  LoginSession,
  MonitoringPolicy,
  Student
} = require('../models');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');
const sessionService = require('../services/sessionService');
const { processHardwareScan } = require('../services/hardwareService');
const { emitEvent } = require('../realtime/io');
const examService = require('../services/examService');


async function requireComputer(pcNumber) {
  if (!pcNumber) throw ApiError.badRequest('pcNumber is required');

  const computer = await Computer.findOne({ pcNumber: String(pcNumber).toUpperCase() });
  if (!computer) {
    throw ApiError.notFound(`No computer is registered with PC number ${pcNumber}`);
  }
  return computer;
}


async function buildState(computer) {
  const [activeSession, exam, policy] = await Promise.all([
    LoginSession.findOne({ computer: computer._id, status: 'active' }).populate('student', 'regNo name username'),
    examService.activeExamForLab(computer.lab),
    MonitoringPolicy.resolveFor(computer.lab)
  ]);

  let examInfo = null;
  if (exam) {
    const { start, end } = examService.examWindow(exam);
    examInfo = { id: exam._id, code: exam.code, name: exam.name, examType: exam.examType, startsAt: start, endsAt: end, autoEnd: exam.autoEnd !== false };
  }

  return {
    computer: { id: computer._id, pcNumber: computer.pcNumber, status: computer.status, lab: computer.lab },
    activeSession: activeSession
      ? {
          id: activeSession._id,
          student: activeSession.student,
          loginTime: activeSession.loginTime,
          sessionType: activeSession.sessionType,
          examSession: activeSession.examSession || null
        }
      : null,
    exam: examInfo,
    policy: {
      minActiveMinutes: policy.minActiveMinutes,
      idleThresholdSeconds: policy.idleThresholdSeconds,
      requiredApps: policy.requiredApps,
      blockedApps: policy.blockedApps,
      blockedDomains: policy.blockedDomains,
      hardwareScanIntervalMinutes: policy.hardwareScanIntervalMinutes
    },
    serverTime: new Date()
  };
}


exports.state = asyncHandler(async (req, res) => {
  const computer = await requireComputer(req.query.pcNumber);
  res.json({ success: true, data: await buildState(computer) });
});


exports.heartbeat = asyncHandler(async (req, res) => {
  const { pcNumber, hostname, ipAddress, macAddress, agentVersion, specs } = req.body;

  const computer = await requireComputer(pcNumber);

  if (hostname) computer.hostname = hostname;
  if (ipAddress) computer.ipAddress = ipAddress;
  if (macAddress) computer.macAddress = macAddress;
  if (agentVersion) computer.agentVersion = agentVersion;
  if (specs) computer.specs = { ...computer.specs, ...specs };

  computer.lastHeartbeatAt = new Date();

  const activeSession = await LoginSession.findOne({
    computer: computer._id,
    status: 'active'
  }).populate('student', 'regNo name username');

  
  if (computer.status === 'offline' || computer.status === 'available' || computer.status === 'in-use') {
    computer.status = activeSession ? 'in-use' : 'available';
  }
  await computer.save();

  const policy = await MonitoringPolicy.resolveFor(computer.lab);

  
  let pendingSignIn = null;
  if (!activeSession) {
    const assignment = await ExamAssignment.findOne({
      computer: computer._id,
      signInStatus: 'pending'
    })
      .populate('student', 'regNo name username')
      .populate('examSession', 'name code status autoSignIn');

    if (
      assignment &&
      assignment.examSession &&
      assignment.examSession.autoSignIn &&
      assignment.examSession.status === 'active'
    ) {
      pendingSignIn = {
        assignmentId: assignment._id,
        examSessionId: assignment.examSession._id,
        examName: assignment.examSession.name,
        seatNumber: assignment.seatNumber,
        student: assignment.student
      };
    }
  }

  const state = await buildState(computer);

  res.json({
    success: true,
    data: {
      exam: state.exam,
      serverTime: state.serverTime,
      computer: {
        id: computer._id,
        pcNumber: computer.pcNumber,
        status: computer.status,
        lab: computer.lab
      },
      activeSession: activeSession
        ? {
            id: activeSession._id,
            student: activeSession.student,
            loginTime: activeSession.loginTime,
            sessionType: activeSession.sessionType
          }
        : null,
      pendingSignIn,
      policy: {
        minActiveMinutes: policy.minActiveMinutes,
        idleThresholdSeconds: policy.idleThresholdSeconds,
        requiredApps: policy.requiredApps,
        blockedApps: policy.blockedApps,
        blockedDomains: policy.blockedDomains,
        hardwareScanIntervalMinutes: policy.hardwareScanIntervalMinutes
      }
    }
  });
});


exports.studentLogin = asyncHandler(async (req, res) => {
  const { pcNumber, username, password } = req.body;

  const computer = await requireComputer(pcNumber);

  if (!username || !password) {
    throw ApiError.badRequest('username and password are required');
  }

  const lookup = String(username).trim().toLowerCase();
  const student = await Student.findOne({
    $or: [{ username: lookup }, { regNo: String(username).trim().toUpperCase() }]
  }).select('+passwordHash');

  if (!student || !(await student.verifyPassword(password))) {
    throw ApiError.unauthorized('Username or password is incorrect');
  }
  if (!student.isActive) {
    throw ApiError.forbidden('This student account has been deactivated');
  }

  const existing = await LoginSession.findOne({ computer: computer._id, status: 'active' });
  if (existing) {
    throw ApiError.conflict('Another session is already open on this computer');
  }

  
  const exam = await examService.activeExamForLab(computer.lab);
  if (exam) {
    const assignment = await ExamAssignment.findOne({ examSession: exam._id, student: student._id }).populate('computer', 'pcNumber');
    if (!assignment) {
      throw ApiError.forbidden(`An exam (${exam.name}) is in progress in this lab. Only registered candidates can sign in.`);
    }
    if (String(assignment.computer?._id) !== String(computer._id)) {
      throw ApiError.forbidden(`You are assigned to ${assignment.computer?.pcNumber || 'another computer'}. Please sit at that computer.`);
    }
  }

  const session = await sessionService.startSession({
    student,
    computer,
    sessionType: exam ? 'exam' : 'lab',
    examSession: exam ? exam._id : null
  });

  res.status(201).json({
    success: true,
    data: {
      sessionId: session._id,
      student: { regNo: student.regNo, name: student.name },
      sessionType: session.sessionType,
      flagged: session.flagged,
      flagReasons: session.flagReasons
    }
  });
});


exports.studentLogout = asyncHandler(async (req, res) => {
  const { sessionId, pcNumber } = req.body;

  let targetId = sessionId;

  if (!targetId) {
    const computer = await requireComputer(pcNumber);
    const active = await LoginSession.findOne({ computer: computer._id, status: 'active' });
    if (!active) throw ApiError.notFound('No open session on this computer');
    targetId = active._id;
  }

  const session = await sessionService.endSession(targetId);

  res.json({
    success: true,
    data: {
      sessionId: session._id,
      activeSeconds: session.activeSeconds,
      flagged: session.flagged,
      flagReasons: session.flagReasons
    }
  });
});


exports.activity = asyncHandler(async (req, res) => {
  const { pcNumber, applications, websites, activeSeconds, idleSeconds } = req.body;
  let { sessionId } = req.body;

  
  if (!sessionId) {
    const computer = await requireComputer(pcNumber);
    const open = await LoginSession.findOne({ computer: computer._id, status: 'active' });
    if (!open) throw ApiError.conflict('No student is signed in on this computer');
    sessionId = open._id;
  }

  const result = await sessionService.recordActivity(sessionId, {
    applications: Array.isArray(applications) ? applications : [],
    websites: Array.isArray(websites) ? websites : [],
    activeSeconds,
    idleSeconds
  });

  if (result && result.flagged) {
    emitEvent('session:flagged', { sessionId, riskScore: result.riskScore });
  }

  res.json({ success: true, data: result });
});


exports.hardwareScan = asyncHandler(async (req, res) => {
  const { pcNumber, devices, scanScope } = req.body;
  const computer = await requireComputer(pcNumber);
  if (!Array.isArray(devices)) {
    throw ApiError.badRequest('devices must be an array of connected hardware');
  }
  const allowedDeviceTypes = ['keyboard', 'mouse', 'monitor', 'system-unit', 'storage', 'headset', 'webcam', 'ups', 'other'];
  if (scanScope !== undefined && (!Array.isArray(scanScope) || scanScope.some((type) => !allowedDeviceTypes.includes(type)))) {
    throw ApiError.badRequest('scanScope must be an array of supported device types');
  }
  computer.lastHeartbeatAt = new Date();
  await computer.save();
  const result = await processHardwareScan(computer, devices, new Date(), scanScope);

  res.json({
    success: true,
    data: {
      pcNumber: computer.pcNumber,
      scanned: devices.length,
      reconnected: result.reconnected,
      removed: result.removed,
      unknown: result.unknown,
      alertsRaised: result.alerts.length
    }
  });
});


exports.examSignIn = asyncHandler(async (req, res) => {
  const { pcNumber, assignmentId } = req.body;

  const computer = await requireComputer(pcNumber);

  const assignment = await ExamAssignment.findById(assignmentId).populate('student');
  if (!assignment) throw ApiError.notFound('Assignment not found');

  if (assignment.computer.toString() !== computer._id.toString()) {
    throw ApiError.badRequest('This assignment belongs to a different computer');
  }
  if (assignment.signInStatus === 'signed-in') {
    throw ApiError.conflict('This candidate is already signed in');
  }

  const exam = await ExamSession.findById(assignment.examSession);
  if (!exam || exam.status !== 'active') {
    throw ApiError.conflict('The exam is not currently running');
  }

  const existing = await LoginSession.findOne({ computer: computer._id, status: 'active' });
  if (existing) throw ApiError.conflict('Another session is already open on this computer');

  const session = await sessionService.startSession({
    student: assignment.student,
    computer,
    sessionType: 'exam',
    examSession: exam._id
  });

  res.status(201).json({
    success: true,
    data: { sessionId: session._id, student: assignment.student.regNo, seat: assignment.seatNumber }
  });
});
