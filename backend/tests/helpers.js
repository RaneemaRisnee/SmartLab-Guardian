/**
 * Shared helpers for the API test suites. They talk to a RUNNING server
 * (npm start) and its MongoDB, using the settings in backend/.env.
 *   node tests/exam-flow.js
 *   node tests/exam-clock.js
 */
const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const ExcelJS = require('exceljs');

const BASE = process.env.TEST_BASE_URL || `http://127.0.0.1:${process.env.PORT || 5000}/api`;
const AGENT_KEY = process.env.AGENT_API_KEY;

async function call(method, route, { token, body, agent, form } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (agent) headers['X-Agent-Key'] = AGENT_KEY;
  if (body) headers['Content-Type'] = 'application/json';
  const response = await fetch(BASE + route, { method, headers, body: form || (body ? JSON.stringify(body) : undefined) });
  const text = await response.text();
  let json;
  try { json = JSON.parse(text); } catch { json = { raw: text.slice(0, 200) }; }
  return { s: response.status, j: json };
}

async function login(email = 'admin@vau.ac.lk', password = 'Admin@12345') {
  const r = await call('POST', '/auth/login', { body: { email, password } });
  return r.j.data && r.j.data.token;
}

/** An .xlsx file in memory listing candidates. Reg numbers are typed in lower case on purpose. */
async function candidatesFile(regNos) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Candidates');
  ws.addRow(['Reg No', 'Name', 'Email']);
  regNos.forEach((r, i) => ws.addRow([r.toLowerCase(), `Exam Student ${i + 1}`, `ex${i + 1}@stu.vau.ac.lk`]));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function upload(route, buffer, token) {
  const form = new FormData();
  form.append('file', new Blob([buffer]), 'candidates.xlsx');
  return call('POST', route, { token, form });
}

function makeReporter() {
  const rows = [];
  return {
    ok(name, condition, detail = '') { rows.push([condition ? 'PASS' : 'FAIL', name, String(detail).slice(0, 170)]); },
    print() {
      for (const r of rows) console.log(r.join(' | '));
      const fails = rows.filter((r) => r[0] === 'FAIL').length;
      console.log(`FAILS: ${fails} of ${rows.length}`);
      return fails;
    }
  };
}

const pad = (n) => String(n).padStart(2, '0');
const today = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

module.exports = { call, login, candidatesFile, upload, makeReporter, today, pad, BASE };
