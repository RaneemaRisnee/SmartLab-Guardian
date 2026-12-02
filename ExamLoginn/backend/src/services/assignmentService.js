const { Computer, ExamAssignment } = require('../models');
const ApiError = require('../utils/ApiError');

function comparePcNumber(a, b) {
  const na = parseInt((a.pcNumber.match(/\d+/) || [0])[0], 10);
  const nb = parseInt((b.pcNumber.match(/\d+/) || [0])[0], 10);
  if (na !== nb) return na - nb;
  return a.pcNumber.localeCompare(b.pcNumber);
}


function shuffle(items) {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}


async function autoAssign(examSession, studentIds, { strategy = 'sequential' } = {}) {
  const computers = await Computer.find({
    lab: examSession.lab,
    status: { $ne: 'maintenance' }
  });

  if (!computers.length) {
    throw ApiError.badRequest('This lab has no usable computers to assign');
  }

  if (studentIds.length > computers.length) {
    throw ApiError.badRequest(
      `Cannot seat ${studentIds.length} students - the lab has only ${computers.length} usable computers`
    );
  }

  let orderedComputers = computers.sort(comparePcNumber);
  if (strategy === 'odd' || strategy === 'even') {
    orderedComputers = orderedComputers.filter((computer) => {
      const match = computer.pcNumber.match(/\d+/);
      if (!match) return false;
      const number = Number(match[0]);
      return strategy === 'odd' ? number % 2 === 1 : number % 2 === 0;
    });
    if (!orderedComputers.length) {
      throw ApiError.badRequest(`No usable ${strategy}-numbered PCs were found in this lab`);
    }
  }

  if (studentIds.length > orderedComputers.length) {
    throw ApiError.badRequest(
      `Cannot seat ${studentIds.length} students using ${strategy} assignment - only ${orderedComputers.length} matching usable PCs are available`
    );
  }

  const orderedStudents = strategy === 'random' ? shuffle(studentIds) : studentIds;

  await ExamAssignment.deleteMany({ examSession: examSession._id });

  const assignments = orderedStudents.map((studentId, index) => ({
    examSession: examSession._id,
    student: studentId,
    computer: orderedComputers[index]._id,
    seatNumber: `S${String(index + 1).padStart(2, '0')}`,
    assignedAt: new Date(),
    signInStatus: 'pending'
  }));

  const created = await ExamAssignment.insertMany(assignments);

  return {
    assigned: created.length,
    unusedComputers: orderedComputers.length - created.length,
    strategy
  };
}

module.exports = { autoAssign, comparePcNumber };
