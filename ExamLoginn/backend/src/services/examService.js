const { ExamAssignment, ExamSession, LoginSession } = require('../models');
const ApiError = require('../utils/ApiError');
const { emitEvent } = require('../realtime/io');


function examWindow(exam) {
  const day = new Date(exam.examDate);
  const [sh, sm] = String(exam.startTime).split(':').map(Number);
  const [eh, em] = String(exam.endTime).split(':').map(Number);
  const start = new Date(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), sh, sm, 0, 0);
  const end = new Date(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), eh, em, 0, 0);
  return { start, end };
}

async function startExam(examId, { by = 'examiner' } = {}) {
  const exam = await ExamSession.findById(examId);
  if (!exam) throw ApiError.notFound('Exam session not found');
  if (exam.status === 'completed' || exam.status === 'cancelled') {
    throw ApiError.conflict(`This exam is already ${exam.status}`);
  }
  if (exam.status !== 'active') {
    exam.status = 'active';
    exam.startedAt = new Date();
    await exam.save();
    emitEvent('exam:started', { examId: exam._id.toString(), by });
  }
  return exam;
}


async function endExamById(examId, { by = 'examiner' } = {}) {
  const sessionService = require('./sessionService');
  const exam = await ExamSession.findById(examId);
  if (!exam) throw ApiError.notFound('Exam session not found');

  const openSessions = await LoginSession.find({ examSession: exam._id, status: 'active' });
  let closed = 0;
  for (const session of openSessions) {
    try {
      await sessionService.endSession(session._id);
      closed += 1;
    } catch (err) {
    }
  }

  await ExamAssignment.updateMany(
    { examSession: exam._id, signInStatus: 'pending' },
    { $set: { signInStatus: 'absent' } }
  );

  exam.status = 'completed';
  exam.endedAt = new Date();
  await exam.save();
  emitEvent('exam:ended', { examId: exam._id.toString(), by, closedSessions: closed });

  return { exam, closedSessions: closed };
}

function activeExamForLab(labId) {
  if (!labId) return null;
  return ExamSession.findOne({ lab: labId, status: 'active' }).sort({ startedAt: -1 });
}


async function runExamClock(now = new Date()) {
  const started = [];
  const ended = [];

  const scheduled = await ExamSession.find({ status: 'scheduled', autoStart: { $ne: false } });
  for (const exam of scheduled) {
    const { start, end } = examWindow(exam);
    if (now >= start && now < end) {
      await startExam(exam._id, { by: 'clock' });
      started.push(exam.code);
    }
  }

  const active = await ExamSession.find({ status: 'active', autoEnd: { $ne: false } });
  for (const exam of active) {
    const { end } = examWindow(exam);
    if (now >= end) {
      await endExamById(exam._id, { by: 'clock' });
      ended.push(exam.code);
    }
  }

  return { started, ended };
}

function startExamClock() {
  const tick = () => runExamClock().then((r) => {
    if (r.started.length) console.log(`Exam clock: started ${r.started.join(', ')}`);
    if (r.ended.length) console.log(`Exam clock: ended ${r.ended.join(', ')}`);
  }).catch((err) => console.error('Exam clock failed:', err.message));
  tick();
  return setInterval(tick, 30 * 1000);
}

module.exports = { examWindow, startExam, endExamById, activeExamForLab, runExamClock, startExamClock };
