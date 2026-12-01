const {
  Computer,
  ExamAssignment,
  ExamSession,
  Lab,
  LoginSession,
  Student
} = require('../models');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');
const examService = require('../services/examService');
const { buildDateRange } = require('../utils/dates');
const { autoAssign } = require('../services/assignmentService');
const { parseSheet, mapStudentRows } = require('../services/excelService');
const sessionService = require('../services/sessionService');
const { emitEvent } = require('../realtime/io');


exports.list = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.lab) filter.lab = req.query.lab;
  if (req.query.status) filter.status = req.query.status;
  if (req.query.examType) filter.examType = req.query.examType;

  const range = buildDateRange(req.query.from, req.query.to);
  if (range) filter.examDate = range;

  const exams = await ExamSession.find(filter)
    .populate('lab', 'code name location')
    .populate('createdBy', 'name role')
    .sort({ examDate: -1 });

  const counts = await ExamAssignment.aggregate([
    { $group: { _id: { exam: '$examSession', status: '$signInStatus' }, count: { $sum: 1 } } }
  ]);

  const byExam = new Map();
  for (const row of counts) {
    const key = row._id.exam.toString();
    const entry = byExam.get(key) || { total: 0, pending: 0, 'signed-in': 0, 'signed-out': 0, absent: 0 };
    entry[row._id.status] = row.count;
    entry.total += row.count;
    byExam.set(key, entry);
  }

  res.json({
    success: true,
    data: exams.map((exam) => ({
      ...exam.toJSON(),
      assignmentCounts: byExam.get(exam._id.toString()) || {
        total: 0,
        pending: 0,
        'signed-in': 0,
        'signed-out': 0,
        absent: 0
      }
    }))
  });
});


exports.getOne = asyncHandler(async (req, res) => {
  const exam = await ExamSession.findById(req.params.id)
    .populate('lab', 'code name location capacity')
    .populate('createdBy', 'name role');
  if (!exam) throw ApiError.notFound('Exam session not found');

  const [assignments, labComputers] = await Promise.all([
    ExamAssignment.find({ examSession: exam._id })
      .populate('student', 'regNo name email username')
      .populate('computer', 'pcNumber status lastHeartbeatAt')
      .sort({ seatNumber: 1 }),
    Computer.find({ lab: exam.lab._id }).select('pcNumber status lastHeartbeatAt lab').sort({ pcNumber: 1 })
  ]);

  res.json({ success: true, data: { exam, assignments, labComputers } });
});

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;


function assertExamTimes(startTime, endTime) {
  if (!TIME_PATTERN.test(String(startTime || '')) || !TIME_PATTERN.test(String(endTime || ''))) {
    throw ApiError.badRequest('Start and end time must be in HH:MM format, for example 09:00');
  }
  if (endTime <= startTime) {
    throw ApiError.badRequest('The exam must end after it starts');
  }
}


exports.create = asyncHandler(async (req, res) => {
  const { code, name, lab, examDate, startTime, endTime, autoSignIn, autoStart, autoEnd, notes, examType } = req.body;

  const labDoc = await Lab.findById(lab);
  if (!labDoc) throw ApiError.badRequest('Select a valid lab for this exam');
  assertExamTimes(startTime, endTime);

  const exam = await ExamSession.create({
    code,
    name,
    examType,
    autoStart,
    autoEnd,
    lab,
    examDate,
    startTime,
    endTime,
    autoSignIn: autoSignIn !== false,
    notes,
    status: 'draft',
    createdBy: req.user._id
  });

  res.status(201).json({ success: true, data: exam });
});


exports.update = asyncHandler(async (req, res) => {
  const existing = await ExamSession.findById(req.params.id);
  if (!existing) throw ApiError.notFound('Exam session not found');

  
  const editable = ['code', 'name', 'examType', 'autoStart', 'autoEnd', 'lab', 'examDate', 'startTime', 'endTime', 'autoSignIn', 'notes'];
  const changes = {};
  for (const key of editable) {
    if (req.body[key] !== undefined) changes[key] = req.body[key];
  }

  if (changes.lab) {
    const labDoc = await Lab.findById(changes.lab);
    if (!labDoc) throw ApiError.badRequest('Select a valid lab for this exam');
  }
  assertExamTimes(changes.startTime ?? existing.startTime, changes.endTime ?? existing.endTime);

  const exam = await ExamSession.findByIdAndUpdate(req.params.id, changes, {
    new: true,
    runValidators: true
  }).populate('lab', 'code name');
  res.json({ success: true, data: exam });
});

exports.remove = asyncHandler(async (req, res) => {
  const exam = await ExamSession.findById(req.params.id);
  if (!exam) throw ApiError.notFound('Exam session not found');

  if (exam.status === 'active') {
    throw ApiError.conflict('Cannot delete an exam that is currently running');
  }

  await ExamAssignment.deleteMany({ examSession: exam._id });
  await exam.deleteOne();

  res.json({ success: true, message: 'Exam session and its assignments deleted' });
});


exports.importCandidates = asyncHandler(async (req, res) => {
  if (!req.file) throw ApiError.badRequest('Upload an .xlsx, .xls or .csv file in the "file" field');

  const exam = await ExamSession.findById(req.params.id);
  if (!exam) throw ApiError.notFound('Exam session not found');

  const rows = await parseSheet(req.file.buffer, req.file.originalname);
  const { valid, errors } = mapStudentRows(rows);

  const defaultPassword = process.env.DEFAULT_STUDENT_PASSWORD || 'Student@123';
  const studentIds = [];
  let createdStudents = 0;

  for (const row of valid) {
    let student = await Student.findOne({ regNo: row.regNo });
    if (!student) {
      student = new Student(row);
      student.password = defaultPassword;
      await student.save();
      createdStudents += 1;
    }
    studentIds.push(student._id);
  }

  if (!studentIds.length) {
    throw ApiError.badRequest('No usable candidate rows were found in the spreadsheet', errors);
  }

  const result = await autoAssign(exam, studentIds, {
    strategy: req.body.strategy || 'sequential'
  });

  if (exam.status === 'draft') {
    exam.status = 'scheduled';
    await exam.save();
  }

  res.json({
    success: true,
    data: {
      totalRows: rows.length,
      candidates: studentIds.length,
      createdStudents,
      skipped: errors.length,
      errors,
      ...result
    }
  });
});


exports.assign = asyncHandler(async (req, res) => {
  const exam = await ExamSession.findById(req.params.id);
  if (!exam) throw ApiError.notFound('Exam session not found');

  let studentIds = req.body.studentIds;

  if (!Array.isArray(studentIds) || !studentIds.length) {
    
    const existing = await ExamAssignment.find({ examSession: exam._id }).select('student');
    studentIds = existing.map((a) => a.student);
  }

  if (!studentIds.length) {
    throw ApiError.badRequest('Add candidates to this exam before assigning computers');
  }

  const result = await autoAssign(exam, studentIds, {
    strategy: req.body.strategy || 'sequential'
  });

  if (exam.status === 'draft') {
    exam.status = 'scheduled';
    await exam.save();
  }

  res.json({ success: true, data: result });
});


exports.signInAll = asyncHandler(async (req, res) => {
  const exam = await ExamSession.findById(req.params.id);
  if (!exam) throw ApiError.notFound('Exam session not found');

  const assignments = await ExamAssignment.find({
    examSession: exam._id,
    signInStatus: 'pending'
  })
    .populate('student')
    .populate('computer');

  if (!assignments.length) {
    throw ApiError.badRequest('There are no candidates left to sign in for this exam');
  }

  const signedIn = [];
  const failed = [];

  for (const assignment of assignments) {
    try {
      if (!assignment.student || !assignment.student.isActive) {
        throw new Error('Student account is missing or deactivated');
      }
      if (!assignment.computer) {
        throw new Error('Assigned computer no longer exists');
      }
      if (assignment.computer.status === 'maintenance') {
        throw new Error(`${assignment.computer.pcNumber} is under maintenance`);
      }

      const existing = await LoginSession.findOne({
        computer: assignment.computer._id,
        status: 'active'
      });
      if (existing) {
        throw new Error(`${assignment.computer.pcNumber} already has an open session`);
      }

      await sessionService.startSession({
        student: assignment.student,
        computer: assignment.computer,
        sessionType: 'exam',
        examSession: exam._id
      });

      signedIn.push({
        regNo: assignment.student.regNo,
        pcNumber: assignment.computer.pcNumber,
        seatNumber: assignment.seatNumber
      });
    } catch (err) {
      failed.push({
        seatNumber: assignment.seatNumber,
        regNo: assignment.student ? assignment.student.regNo : 'unknown',
        reason: err.message
      });
    }
  }

  exam.status = 'active';
  if (!exam.startedAt) exam.startedAt = new Date();
  await exam.save();

  emitEvent('exam:signed-in', { examId: exam._id.toString(), signedIn: signedIn.length });

  res.json({
    success: true,
    data: { signedIn: signedIn.length, failedCount: failed.length, signedInDetail: signedIn, failed }
  });
});


exports.startExam = asyncHandler(async (req, res) => {
  const exam = await examService.startExam(req.params.id);
  res.json({ success: true, data: { exam } });
});


exports.endExam = asyncHandler(async (req, res) => {
  const { exam, closedSessions } = await examService.endExamById(req.params.id);
  res.json({ success: true, data: { closedSessions, exam } });
});


exports.reassign = asyncHandler(async (req, res) => {
  const assignment = await ExamAssignment.findOne({
    _id: req.params.assignmentId,
    examSession: req.params.id
  });
  if (!assignment) throw ApiError.notFound('Assignment not found');

  if (assignment.signInStatus === 'signed-in') {
    throw ApiError.conflict('Sign this candidate out before moving them to another computer');
  }

  const computer = await Computer.findById(req.body.computerId);
  if (!computer) throw ApiError.badRequest('Computer not found');

  const taken = await ExamAssignment.findOne({
    examSession: assignment.examSession,
    computer: computer._id,
    _id: { $ne: assignment._id }
  });
  if (taken) throw ApiError.conflict(`${computer.pcNumber} is already assigned in this exam`);

  assignment.computer = computer._id;
  assignment.assignedAt = new Date();
  await assignment.save();

  res.json({ success: true, data: assignment });
});
