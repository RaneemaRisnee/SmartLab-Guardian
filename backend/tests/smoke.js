/**
 * A quick check that the main parts still answer: every list endpoint, the roles,
 * the pendrive removal alert, and capital letters not mattering.
 *   node tests/smoke.js
 */
const { call, login, makeReporter } = require('./helpers');
const t = makeReporter();

(async () => {
  const A = await login();
  const lecturer = await login('lecturer@vau.ac.lk', 'Lecturer@12345');
  t.ok('admin and lecturer can sign in', !!A && !!lecturer);
  t.ok('upper-case e-mail still signs in', (await call('POST', '/auth/login', { body: { email: 'ADMIN@VAU.AC.LK', password: 'Admin@12345' } })).s === 200);
  t.ok('a wrong password is refused', (await call('POST', '/auth/login', { body: { email: 'admin@vau.ac.lk', password: 'nope' } })).s === 401);

  const lists = ['/auth/me', '/dashboard/overview', '/students', '/labs', '/computers', '/sessions', '/sessions/live', '/attendance', '/hardware', '/hardware/summary', '/hardware/gaps', '/alerts', '/exams', '/reports/usage', '/reports/attendance', '/reports/hardware', '/policies'];
  for (const route of lists) {
    const [withToken, without] = [await call('GET', route, { token: A }), await call('GET', route)];
    t.ok(`GET ${route}: 200 signed in, 401 signed out`, withToken.s === 200 && without.s === 401, `${withToken.s}/${without.s}`);
  }
  t.ok('a lecturer cannot read the user list', (await call('GET', '/auth/users', { token: lecturer })).s === 403);
  t.ok('a lecturer cannot import hardware', (await call('POST', '/hardware/import', { token: lecturer })).s === 403);
  t.ok('an agent request without the key is refused', (await call('POST', '/agent/heartbeat', { body: { pcNumber: 'PCA-01' } })).s === 401);

  const open = (await call('GET', '/alerts?status=open&limit=1', { token: A })).j.data.pagination.total;
  const openCaps = (await call('GET', '/alerts?status=OPEN&limit=1', { token: A })).j.data.pagination.total;
  t.ok('a filter in capital letters finds the same records', open === openCaps, `${open} vs ${openCaps}`);

  // Pendrive: plug a drive in, pull it out, and an alert appears exactly once.
  const scan = (devices) => call('POST', '/agent/hardware-scan', { agent: true, body: { pcNumber: 'PCB-75', scanScope: ['storage'], devices } });
  const drive = { deviceType: 'storage', vendor: 'SanDisk', model: 'Ultra', serialNumber: '' };
  const plugged = await scan([drive]);
  t.ok('pendrive plugged in is recognised', plugged.s === 200 && plugged.j.data.removed.length === 0, JSON.stringify(plugged.j.data));
  const pulled = await scan([]);
  t.ok('pulling it out raises one alert', pulled.s === 200 && pulled.j.data.alertsRaised === 1, JSON.stringify(pulled.j.data));
  t.ok('scanning again does not raise a second one', (await scan([])).j.data.alertsRaised === 0);
  await scan([drive]);

  process.exit(t.print() ? 1 : 0);
})().catch((e) => { console.error('ERROR', e); process.exit(1); });
