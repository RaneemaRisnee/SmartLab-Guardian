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

  // ---- exam rules
  await t('blocked programs match on name OR window title, any capitals', () => {
    assert.ok(enf.matchesBlocked({ name: 'steam', title: '' }, ['Steam']));
    assert.ok(enf.matchesBlocked({ name: 'vlc', title: 'VLC media player' }, ['VLC Media Player']));
    assert.ok(!enf.matchesBlocked({ name: 'Code', title: 'main.js' }, ['Steam', 'VLC']));
  });
  await t('closing blocked programs: on closes each once, log closes nothing, off does nothing', async () => {
    const apps = [{ name: 'steam', title: 'Steam' }, { name: 'steam', title: 'Steam Login' }, { name: 'Code', title: 'x' }];
    const killed = []; const logs = [];
    let r = await enf.closeBlockedApps(apps, ['steam'], { mode: 'on', kill: async (n) => { killed.push(n); return true; }, log: (m) => logs.push(m) });
    assert.deepEqual(r, ['steam']); assert.deepEqual(killed, ['steam']);
    killed.length = 0;
    await enf.closeBlockedApps(apps, ['steam'], { mode: 'log', kill: async (n) => killed.push(n), log: (m) => logs.push(m) });
    assert.deepEqual(killed, []); assert.ok(logs.some((l) => l.includes('would close')));
    assert.deepEqual(await enf.closeBlockedApps(apps, ['steam'], { mode: 'off', kill: async (n) => killed.push(n) }), []);
  });
  await t('website names are cleaned: urls, www, capitals, junk', () => {
    assert.equal(enf.cleanDomain('https://www.Facebook.com/home'), 'facebook.com'); assert.equal(enf.cleanDomain('TikTok.com'), 'tiktok.com');
    assert.equal(enf.cleanDomain('not a domain'), null); assert.equal(enf.cleanDomain('localhost'), null); assert.equal(enf.cleanDomain(''), null);
  });
  const hosts = path.join(os.tmpdir(), 'sg-hosts-test');
  await t('hosts file: block added, other lines kept, removed completely afterwards', () => {
    const original = '127.0.0.1 localhost\r\n10.0.0.5 fileserver\r\n';
    fs.writeFileSync(hosts, original);
    const r = enf.applyHostsBlock(['facebook.com', 'https://www.tiktok.com/x', 'nonsense words'], hosts);
    assert.ok(r.ok); assert.deepEqual(r.domains, ['facebook.com', 'tiktok.com']);
    const text = fs.readFileSync(hosts, 'utf8');
    assert.ok(text.includes('127.0.0.1 facebook.com') && text.includes('127.0.0.1 www.tiktok.com') && text.includes('10.0.0.5 fileserver'));
    enf.applyHostsBlock(['facebook.com', 'https://www.tiktok.com/x'], hosts);
    assert.equal((fs.readFileSync(hosts, 'utf8').match(/exam block \(/g) || []).length, 1, 'applying twice must not stack blocks');
    const cleared = enf.clearHostsBlock(hosts);
    assert.ok(cleared.ok && cleared.changed);
    const after = fs.readFileSync(hosts, 'utf8');
    assert.ok(!after.includes('SmartLab') && !after.includes('facebook') && after.includes('10.0.0.5 fileserver'));
    assert.equal(enf.clearHostsBlock(hosts).changed, false);
  });
  await t('hosts file: an unwritable file gives an error, not a crash', () => {
    const r = enf.applyHostsBlock(['facebook.com'], '/nonexistent/dir/hosts');
    assert.equal(r.ok, false); assert.ok(r.error);
  });

  // ---- the lock window
  await t('lock window: lock, then status; a closed window is reopened; hide closes it', () => {
    const spawned = [];
    const spawn = (file, args) => {
      const handlers = {};
      const child = { pid: 100 + spawned.length, killed: false, kill() { child.killed = true; handlers.exit && handlers.exit(); }, on(ev, fn) { handlers[ev] = fn; return child; } };
      spawned.push({ child, args, file });
      return child;
    };
    const k = createKiosk({ url: 'http://127.0.0.1:4777/', browser: { kind: 'edge', file: 'C:\\edge.exe' }, spawn, platform: 'linux', log: () => {} });
    k.ensure('lock'); assert.equal(spawned.length, 1);
    assert.ok(spawned[0].args.includes('--kiosk') && spawned[0].args.includes('--edge-kiosk-type=fullscreen'));
    k.ensure('lock'); assert.equal(spawned.length, 1, 'no duplicate window');
    k.ensure('status'); assert.equal(spawned.length, 2); assert.ok(spawned[0].child.killed, 'lock window closed');
    assert.ok(spawned[1].args.some((a) => a.startsWith('--app=')) && spawned[1].args.includes('--window-size=400,300'));
    spawned[1].child.kill(); k.ensure('status'); assert.equal(spawned.length, 3, 'the watchdog reopened it');
    k.hide(); assert.ok(spawned[2].child.killed);
  });
  await t('lock window: no browser installed does nothing and does not crash', () => {
    assert.equal(createKiosk({ url: 'x', browser: null, spawn() { throw new Error('no'); } }).ensure('lock'), false);
  });
  await t('browser lookup prefers Edge and falls back to Chrome', () => {
    const env = { ProgramFiles: 'C:\\PF', 'ProgramFiles(x86)': 'C:\\PF86' };
    assert.equal(findBrowser(env, (f) => f.includes('msedge')).kind, 'edge');
    assert.equal(findBrowser(env, (f) => f.includes('chrome.exe')).kind, 'chrome');
    assert.equal(findBrowser(env, () => false), null);
  });

  