
const mongoose = require('mongoose');
const { call, login, candidatesFile, upload, makeReporter, today } = require('./helpers');

const t = makeReporter();
const agent = (method, route, body) => call(method, route, { agent: true, body });
const REGS = ['2099/EX/01', '2099/EX/02', '2099/EX/03'];

async function cleanup() {
  const { Lab, Computer, Student, ExamSession, ExamAssignment, LoginSession, ApplicationUsage, AttendanceRecord } = require('../src/models');
  const lab = await Lab.findOne({ code: 'EXL' });
  const students = await Student.find({ regNo: /^2099\/EX\// });
  const sessions = await LoginSession.find({ student: { $in: students.map((s) => s._id) } });
  await ApplicationUsage.deleteMany({ session: { $in: sessions.map((s) => s._id) } });
  await AttendanceRecord.deleteMany({ student: { $in: students.map((s) => s._id) } });
  await LoginSession.deleteMany({ _id: { $in: sessions.map((s) => s._id) } });
  const exams = await ExamSession.find({ code: /^ZZ-FLOW/ });
  await ExamAssignment.deleteMany({ examSession: { $in: exams.map((e) => e._id) } });
  await ExamSession.deleteMany({ _id: { $in: exams.map((e) => e._id) } });
  await Student.deleteMany({ regNo: /^2099\/EX\// });
  if (lab) {
    await Computer.deleteMany({ lab: lab._id });
    await lab.deleteOne();
  }
}

(async () => {
  await mongoose.connect(process.env.MONGO_URI);
  await cleanup();
  const A = await login();

  
  await call('PUT', '/policies', { token: A, body: { minActiveMinutes: 0, requiredApps: ['Visual Studio Code'], blockedApps: ['Steam'] } });
  const lab = (await call('POST', '/labs', { token: A, body: { code: 'EXL', name: 'Exam Test Lab', capacity: 4 } })).j.data;
  for (let i = 1; i <= 4; i += 1) await call('POST', '/computers', { token: A, body: { pcNumber: `EX-0${i}`, lab: lab._id, status: 'available' } });

  const ex = await call('POST', '/exams', {
    token: A,
    body: { code: 'ZZ-FLOW-1', name: 'Flow Test Exam', examType: 'ica', lab: lab._id, examDate: today(), startTime: '00:00', endTime: '23:59', autoStart: false, autoEnd: false }
  });
  t.ok('exam created with automatic start/end switched off', ex.s === 201 && ex.j.data.autoStart === false && ex.j.data.autoEnd === false, ex.s);
  const examId = ex.j.data._id;

  let r = await upload(`/exams/${examId}/candidates`, await candidatesFile(REGS), A);
  t.ok('candidates imported (reg numbers typed in lower case)', r.s === 200, JSON.stringify(r.j.data));
  r = await call('POST', `/exams/${examId}/assign`, { token: A, body: { strategy: 'sequential' } });
  t.ok('candidates seated', r.s === 200, JSON.stringify(r.j.data));

  const detail = await call('GET', `/exams/${examId}`, { token: A });
  const pcOf = Object.fromEntries(REGS.map((reg) => {
    const a = detail.j.data.assignments.find((x) => x.student && x.student.regNo === reg);
    return [reg, a && a.computer && a.computer.pcNumber];
  }));
  const [s1, s2, s3] = REGS;
  const signIn = (pc, username) => agent('POST', '/agent/login', { pcNumber: pc, username, password: 'Student@123' });

  
  r = await signIn('EX-04', s1);
  t.ok('before the exam starts: normal lab sign-in works', r.s === 201 && r.j.data.sessionType === 'lab', `${r.s} ${r.j.data && r.j.data.sessionType}`);
  if (r.s === 201) await agent('POST', '/agent/logout', { pcNumber: 'EX-04' });

  
  r = await call('POST', `/exams/${examId}/start`, { token: A });
  t.ok('examiner starts the exam (students sign in themselves)', r.s === 200 && r.j.data.exam.status === 'active', r.s);
  let st = await call('GET', '/agent/state?pcNumber=EX-04', { agent: true });
  t.ok('PC state shows the running exam and when it ends', st.s === 200 && st.j.data.exam && st.j.data.exam.name === 'Flow Test Exam' && !!st.j.data.exam.endsAt, JSON.stringify(st.j.data.exam));

  
  const wrongPc = ['EX-01', 'EX-02', 'EX-03', 'EX-04'].find((p) => p !== pcOf[s1]);
  r = await signIn(wrongPc, s1);
  t.ok('candidate at the WRONG PC is refused and told the right one', r.s === 403 && r.j.message.includes(pcOf[s1]), `${r.s} ${r.j.message}`);
  r = await signIn('EX-04', '2021ict128');
  t.ok('a non-candidate is refused while the exam runs', r.s === 403 && /exam/i.test(r.j.message), `${r.s} ${r.j.message}`);

  
  r = await signIn(pcOf[s1], s1.toLowerCase());
  t.ok('candidate signs in at their own PC (type exam, reg number in lower case)', r.s === 201 && r.j.data.sessionType === 'exam', `${r.s} ${JSON.stringify(r.j.data || r.j)}`);
  const sessionId = r.j.data && r.j.data.sessionId;
  t.ok('a second sign-in on the busy PC is refused', (await signIn(pcOf[s1], s1)).s === 409);

  
  const apps = [
    { appName: 'Code', windowTitle: 'main.js - Visual Studio Code', durationSeconds: 60 },
    { appName: 'steam', windowTitle: 'Steam', durationSeconds: 0 }
  ];
  r = await agent('POST', '/agent/activity', { pcNumber: pcOf[s1], applications: apps, activeSeconds: 60, idleSeconds: 0 });
  t.ok('activity reported by PC number is accepted', r.s === 200, `${r.s} ${JSON.stringify(r.j).slice(0, 100)}`);
  t.ok('a blocked app (Steam) flags the session', r.j.data && r.j.data.flagged === true && (r.j.data.flagReasons || []).some((x) => /blocked/i.test(x)), JSON.stringify(r.j.data && r.j.data.flagReasons));
  await agent('POST', '/agent/activity', { pcNumber: pcOf[s1], applications: apps, activeSeconds: 60, idleSeconds: 0 });
  const { ApplicationUsage } = require('../src/models');
  const rows = await ApplicationUsage.find({ session: sessionId });
  const code = rows.find((a) => a.appName === 'Code');
  t.ok('app usage is one row per app and durations add up (2 rows, Code = 120 s)', rows.length === 2 && code && code.durationSeconds === 120, `rows ${rows.length}, Code ${code && code.durationSeconds}s`);
  t.ok('activity from a PC with nobody signed in is refused (409)', (await agent('POST', '/agent/activity', { pcNumber: 'EX-04', applications: apps })).s === 409);

  
  r = await call('POST', `/exams/${examId}/end`, { token: A });
  t.ok('ending the exam closes the open session', r.s === 200 && r.j.data.closedSessions === 1, JSON.stringify(r.j.data && { closed: r.j.data.closedSessions, status: r.j.data.exam && r.j.data.exam.status }));
  st = await call('GET', `/agent/state?pcNumber=${pcOf[s1]}`, { agent: true });
  t.ok('the PC is free again and no exam is shown', st.j.data.activeSession === null && st.j.data.exam === null && st.j.data.computer.status === 'available', st.j.data.computer.status);
  const after = await call('GET', `/exams/${examId}`, { token: A });
  const status = (reg) => { const a = after.j.data.assignments.find((x) => x.student && x.student.regNo === reg); return a && a.signInStatus; };
  t.ok('candidates who never came are absent; the one who sat is signed-out', status(s2) === 'absent' && status(s3) === 'absent' && status(s1) === 'signed-out', [s1, s2, s3].map(status).join(','));
  const attendance = await call('GET', '/attendance?limit=20', { token: A });
  const rec = attendance.j.data.items.find((a) => a.student && a.student.regNo === s1);
  t.ok('required app "Visual Studio Code" counts as used (matched through the window title)', rec && (rec.requiredAppsMissing || []).length === 0, rec && JSON.stringify(rec.requiredAppsMissing));

  
  r = await signIn('EX-04', '2021ict128');
  t.ok('after the exam anyone can sign in again (type lab)', r.s === 201 && r.j.data.sessionType === 'lab', r.s);
  if (r.s === 201) await agent('POST', '/agent/logout', { pcNumber: 'EX-04' });

  await call('PUT', '/policies', { token: A, body: { requiredApps: [], blockedApps: ['Steam', 'VLC Media Player'], minActiveMinutes: 30 } });
  await cleanup();
  await mongoose.disconnect();
  process.exit(t.print() ? 1 : 0);
})().catch((e) => { console.error('ERROR', e); process.exit(1); });
