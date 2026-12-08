const mongoose = require('mongoose');
const { call, login, makeReporter, today, pad } = require('./helpers');

const t = makeReporter();
const CODES = ['ZZ-CLK-AUTO', 'ZZ-CLK-MAN', 'ZZ-CLK-FUT'];

(async () => {
  await mongoose.connect(process.env.MONGO_URI);
  const { ExamSession, Lab } = require('../src/models');
  const service = require('../src/services/examService');
  const A = await login();
  await ExamSession.deleteMany({ code: { $in: CODES } });

  let lab = await Lab.findOne({ code: 'CLKLAB' });
  if (!lab) lab = (await call('POST', '/labs', { token: A, body: { code: 'CLKLAB', name: 'Clock Test Lab', capacity: 1 } })).j.data;

  const now = new Date();
  const hm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const make = (code, extra) => call('POST', '/exams', { token: A, body: { code, name: code, lab: lab._id, examDate: today(), startTime: '00:00', endTime: '23:59', ...extra } });
  const auto = await make(CODES[0], {});
  await make(CODES[1], { autoStart: false });
  await make(CODES[2], { startTime: hm(new Date(now.getTime() + 3600e3)) });
  t.ok('automatic start and end are on by default', auto.j.data.autoStart === true && auto.j.data.autoEnd === true);

  await ExamSession.updateMany({ code: { $in: CODES } }, { $set: { status: 'scheduled' } });
  const statusOf = async (code) => (await ExamSession.findOne({ code })).status;

  const first = await service.runExamClock(new Date());
  t.ok('the clock starts an exam whose time has come', first.started.includes(CODES[0]) && (await statusOf(CODES[0])) === 'active', JSON.stringify(first));
  t.ok('the clock leaves a manual-start exam alone', (await statusOf(CODES[1])) === 'scheduled');
  t.ok('the clock leaves a future exam alone', (await statusOf(CODES[2])) === 'scheduled');

  const late = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 30);
  const second = await service.runExamClock(late);
  t.ok('the clock ends an exam at its end time', second.ended.includes(CODES[0]) && (await statusOf(CODES[0])) === 'completed', JSON.stringify(second));
  const third = await service.runExamClock(late);
  t.ok('running the clock again changes nothing', !third.ended.includes(CODES[0]) && !third.started.includes(CODES[0]), JSON.stringify(third));

  const w = service.examWindow({ examDate: new Date('2026-12-01'), startTime: '09:30', endTime: '11:00' });
  t.ok('examWindow reads the typed date and HH:MM', w.start.getDate() === 1 && w.start.getMonth() === 11 && w.start.getHours() === 9 && w.start.getMinutes() === 30 && w.end.getHours() === 11);

  await ExamSession.deleteMany({ code: { $in: CODES } });
  await Lab.deleteOne({ code: 'CLKLAB' });
  await mongoose.disconnect();
  process.exit(t.print() ? 1 : 0);
})().catch((e) => { console.error('ERROR', e); process.exit(1); });
