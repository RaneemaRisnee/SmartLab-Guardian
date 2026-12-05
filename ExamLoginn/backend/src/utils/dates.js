
function startOfDay(date = new Date()) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}


function endOfDay(date = new Date()) {
  const d = new Date(date);
  d.setHours(23, 59, 59, 999);
  return d;
}


function buildDateRange(from, to) {
  const range = {};
  if (from) range.$gte = startOfDay(from);
  if (to) range.$lte = endOfDay(to);
  return Object.keys(range).length ? range : undefined;
}


function toMinutes(seconds = 0) {
  return Math.round((seconds / 60) * 10) / 10;
}

module.exports = { startOfDay, endOfDay, buildDateRange, toMinutes };
