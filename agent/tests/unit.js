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

  // ---- the controller
  const makeController = (extra = {}) => {
    const calls = { posts: [], hosts: [], clears: 0, closed: [], screen: [] };
    let server = { activeSession: null, exam: null, policy: { idleThresholdSeconds: 300, blockedApps: ['steam'], blockedDomains: ['facebook.com'] }, serverTime: new Date().toISOString() };
    let down = false; let clock = 1000000;
    const api = {
      get: async () => { if (down) throw new Error('fetch failed'); return JSON.parse(JSON.stringify(server)); },
      post: async (route, body) => { calls.posts.push([route, body]); if (extra.postError) throw new Error(extra.postError); return {}; }
    };
    const controller = createStudentController({
      pcNumber: 'EX-01', api,
      collect: async () => ({ idleSeconds: 1, apps: [{ name: 'steam', title: 'Steam', foreground: true }, { name: 'Code', title: 'Visual Studio Code', foreground: false }] }),
      enforce: {
        applyHostsBlock: (d) => { calls.hosts.push(d); return { ok: true, domains: d }; },
        clearHostsBlock: () => { calls.clears += 1; return { ok: true }; },
        closeBlockedApps: async (apps, blocked) => { const hit = apps.filter((a) => blocked.some((b) => a.name.includes(b))).map((a) => a.name); calls.closed.push(...hit); return hit; }
      },
      kiosk: { ensure: (m) => calls.screen.push(m), hide: () => calls.screen.push('hide') },
      enforcement: extra.enforcement || 'on', now: () => clock, log: () => {}
    });
    return { controller, calls, set: (s) => { server = { ...server, ...s }; }, down: (v) => { down = v; }, advance: (ms) => { clock += ms; } };
  };
  const sessionOf = (type) => ({ id: 's1', student: { name: 'Ann', regNo: '2022/ICT/1' }, loginTime: new Date().toISOString(), sessionType: type });

  await t('controller: lock screen while nobody is signed in, small status window once someone is', async () => {
    const x = makeController(); await x.controller.start();
    assert.equal(x.calls.screen.at(-1), 'lock'); assert.equal(x.controller.viewState().signedIn, false);
    x.set({ activeSession: sessionOf('lab') }); await x.controller.refresh();
    assert.equal(x.calls.screen.at(-1), 'status'); assert.equal(x.controller.viewState().student.name, 'Ann');
  });
  await t('controller: an exam session blocks websites, a lab session does not, and the block ends with the session', async () => {
    const lab = makeController(); await lab.controller.start(); lab.set({ activeSession: sessionOf('lab') }); await lab.controller.refresh();
    assert.equal(lab.calls.hosts.length, 0);
    const x = makeController(); await x.controller.start(); x.set({ activeSession: sessionOf('exam') }); await x.controller.refresh();
    assert.deepEqual(x.calls.hosts[0], ['facebook.com']);
    await x.controller.refresh(); assert.equal(x.calls.hosts.length, 1, 'applied once, not on every check');
    const before = x.calls.clears; x.set({ activeSession: null }); await x.controller.refresh(); assert.equal(x.calls.clears, before + 1);
  });
  await t('controller: activity report names the PC, the apps and the active time; blocked programs are closed only in exams', async () => {
    const lab = makeController(); await lab.controller.start(); lab.set({ activeSession: sessionOf('lab') }); await lab.controller.refresh(); lab.advance(30000);
    const report = await lab.controller.activityTick();
    assert.equal(report.activeSeconds, 30); assert.equal(lab.calls.closed.length, 0, 'a lab session closes nothing');
    const [route, body] = lab.calls.posts.at(-1);
    assert.equal(route, 'activity'); assert.equal(body.pcNumber, 'EX-01');
    assert.ok(body.applications.some((a) => a.appName === 'Code' && a.windowTitle === 'Visual Studio Code'));
    const exam = makeController(); await exam.controller.start(); exam.set({ activeSession: sessionOf('exam') }); await exam.controller.refresh(); exam.advance(30000); await exam.controller.activityTick();
    assert.deepEqual(exam.calls.closed, ['steam']);
    assert.ok(exam.calls.posts.some(([r, b]) => r === 'activity' && b.applications.some((a) => a.appName === 'steam')), 'the blocked program is still reported as evidence');
  });
  await t('controller: ENFORCEMENT=off never touches the hosts file', async () => {
    const x = makeController({ enforcement: 'off' }); await x.controller.start(); x.set({ activeSession: sessionOf('exam') }); await x.controller.refresh();
    assert.equal(x.calls.hosts.length, 0); assert.equal(x.calls.clears, 0);
  });
  await t('controller: nothing is reported when nobody is signed in', async () => {
    const x = makeController(); await x.controller.start();
    assert.equal(await x.controller.activityTick(), null); assert.equal(x.calls.posts.length, 0);
  });
  await t('controller: when the server is unreachable it keeps the last state and says disconnected', async () => {
    const x = makeController(); await x.controller.start(); x.set({ activeSession: sessionOf('lab') }); await x.controller.refresh();
    x.down(true); await x.controller.refresh();
    const v = x.controller.viewState(); assert.equal(v.connected, false); assert.equal(v.signedIn, true);
  });
  await t('controller: a sign-in error is shown without the status code in front', async () => {
    const x = makeController({ postError: '403 You are assigned to EX-02. Please sit at that computer.' }); await x.controller.start();
    const r = await x.controller.login('a', 'b');
    assert.equal(r.ok, false); assert.equal(r.message, 'You are assigned to EX-02. Please sit at that computer.');
  });

  // ---- the sign-in screen server
  await t('screen server: page and state served; a foreign Host name is refused; bad input rejected', async () => {
    const ui = createUiServer({ getState: () => ({ ok: 1 }), login: async (u) => ({ ok: true, u }), logout: async () => ({ ok: true }), port: 0 });
    const port = await ui.start();
    const request = (method, route, host, body) => new Promise((resolve, reject) => {
      const r = http.request({ host: '127.0.0.1', port, path: route, method, headers: { host: host || `127.0.0.1:${port}`, 'content-type': 'application/json' } }, (res) => {
        let data = ''; res.on('data', (c) => { data += c; }); res.on('end', () => resolve({ s: res.statusCode, b: data, h: res.headers }));
      });
      r.on('error', reject); if (body) r.write(body); r.end();
    });
    let r = await request('GET', '/'); assert.equal(r.s, 200); assert.ok(r.b.includes('SmartLab Guardian')); assert.ok(r.h['content-security-policy']);
    r = await request('GET', '/api/state'); assert.deepEqual(JSON.parse(r.b), { ok: 1 });
    r = await request('GET', '/api/state', 'evil.example.com'); assert.equal(r.s, 403);
    r = await request('POST', '/api/login', null, JSON.stringify({ username: '', password: '' })); assert.equal(r.s, 400);
    r = await request('POST', '/api/login', null, JSON.stringify({ username: 'x', password: 'y' })); assert.equal(JSON.parse(r.b).ok, true);
    r = await request('POST', '/api/login', null, '{not json'); assert.equal(r.s, 500);
    r = await request('GET', '/nope'); assert.equal(r.s, 404);
    await ui.stop();
  });

  for (const r of results) console.log(r.join(' | '));
  const fails = results.filter((r) => r[0] === 'FAIL').length;
  console.log(`FAILS: ${fails} of ${results.length}`);
  process.exit(fails ? 1 : 0);
})();
