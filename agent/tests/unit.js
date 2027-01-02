/**
 * Tests for the lab-PC agent's own logic. No server, no Windows and no real USB needed:
 *   node agent/tests/unit.js
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const L = path.join(__dirname, '..', 'lib');
const { buildReport, normalizeSnapshot, collectSnapshot } = require(path.join(L, 'activity'));
const enf = require(path.join(L, 'enforce'));
const { createKiosk, findBrowser } = require(path.join(L, 'kiosk'));
const { createStudentController } = require(path.join(L, 'student'));
const { createUiServer } = require(path.join(L, 'ui-server'));

const results = [];
const t = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); } catch (e) { results.push(['FAIL', `${name} -> ${e.message.split('\n')[0]}`]); }
};

(async () => {
  // ---- what the student is doing
  await t('report: a working student has active time and the front app earns it', () => {
    const r = buildReport({ snapshot: { idleSeconds: 3, apps: [{ name: 'Code', title: 'a.js - Visual Studio Code', foreground: true }, { name: 'chrome', title: 'Docs', foreground: false }] }, elapsedSeconds: 30, idleThresholdSeconds: 300 });
    assert.equal(r.activeSeconds, 30); assert.equal(r.idleSeconds, 0);
    assert.equal(r.applications.find((a) => a.appName === 'Code').durationSeconds, 30);
    assert.equal(r.applications.find((a) => a.appName === 'chrome').durationSeconds, 0);
  });
  await t('report: no keyboard or mouse for 10 minutes counts as idle', () => {
    const r = buildReport({ snapshot: { idleSeconds: 600, apps: [{ name: 'Code', title: 'x', foreground: true }] }, elapsedSeconds: 30, idleThresholdSeconds: 300 });
    assert.equal(r.activeSeconds, 0); assert.equal(r.idleSeconds, 30); assert.equal(r.applications[0].durationSeconds, 0);
  });
  await t('report: a long gap cannot invent hours (capped at 120 s)', () => assert.equal(buildReport({ snapshot: { idleSeconds: 0, apps: [] }, elapsedSeconds: 9999 }).activeSeconds, 120));
  await t('report: a program with two windows is listed once, with the front title', () => {
    const r = buildReport({ snapshot: { idleSeconds: 0, apps: [{ name: 'chrome', title: 'back', foreground: false }, { name: 'Chrome', title: 'front', foreground: true }] }, elapsedSeconds: 10 });
    assert.equal(r.applications.length, 1); assert.equal(r.applications[0].windowTitle, 'front');
  });
  await t('snapshot: Windows noise and our own screen are ignored; a single app (not a list) works', () => {
    const s = normalizeSnapshot({ idleSeconds: '4', apps: { name: 'Code', title: 'x', foreground: true } });
    assert.equal(s.apps.length, 1); assert.equal(s.idleSeconds, 4);
    const n = normalizeSnapshot({ apps: [{ name: 'TextInputHost', title: 'Microsoft Text Input Application' }, { name: 'msedge', title: 'SmartLab Guardian' }, { name: 'explorer', title: 'Program Manager' }, { name: 'notepad', title: 'a.txt' }] });
    assert.deepEqual(n.apps.map((a) => a.name), ['notepad']);
  });
  await t('snapshot: a non-Windows PC reports an empty screen', async () => assert.deepEqual(await collectSnapshot({}, 'linux'), { idleSeconds: 0, apps: [] }));
  await t('snapshot: the ACTIVITY_SOURCE_FILE test hook is read', async () => {
    const f = path.join(os.tmpdir(), 'sg-snap.json');
    fs.writeFileSync(f, JSON.stringify({ idleSeconds: 1, apps: [{ name: 'Code', title: 't', foreground: true }] }));
    assert.equal((await collectSnapshot({ ACTIVITY_SOURCE_FILE: f }, 'linux')).apps[0].name, 'Code');
  });

  