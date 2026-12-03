'use strict';

const { buildReport } = require('./activity');

/**
 * Everything the lab PC does about the student in front of it, with the outside
 * world (the server, the screen, the hosts file) passed in so it can be tested.
 *
 *  - asks the server every few seconds who is signed in and whether an exam is running;
 *  - signs the student in or out when they use the screen;
 *  - while someone is signed in, reports which programs are open and how active they are;
 *  - during an exam, closes blocked programs and blocks blocked websites;
 *  - keeps the lock screen up while nobody is signed in.
 */
function createStudentController({ pcNumber, api, collect, enforce, kiosk = null, enforcement = 'on', now = Date.now, log = console.log }) {
  let state = null; // last answer from the server
  let connected = false;
  let lastTick = now();
  let blockedDomainsApplied = null; // the domain list currently written to the hosts file, or null
  let refreshing = false;

  const friendly = (message) => String(message || 'Something went wrong').replace(/^\d{3}\s+/, '');
  const session = () => state?.activeSession || null;
  const isExamSession = () => session()?.sessionType === 'exam';

  function syncHostsBlock() {
    if (enforcement !== 'on') return;
    const wantBlock = isExamSession();
    const domains = (state?.policy?.blockedDomains || []).slice().sort().join(',');
    if (wantBlock && blockedDomainsApplied !== domains) {
      const result = enforce.applyHostsBlock(state.policy.blockedDomains);
      if (result.ok) {
        blockedDomainsApplied = domains;
        log(`ENFORCEMENT: blocked websites for the exam (${result.domains.join(', ') || 'none listed'})`);
      } else {
        log(`ENFORCEMENT: could not block websites (${result.error}). Run the agent as administrator to enable this.`);
        blockedDomainsApplied = domains; // do not retry every few seconds
      }
    } else if (!wantBlock && blockedDomainsApplied !== null) {
      enforce.clearHostsBlock();
      blockedDomainsApplied = null;
      log('ENFORCEMENT: website blocking removed');
    }
  }

  function syncScreen() {
    if (!kiosk) return;
    kiosk.ensure(session() ? 'status' : 'lock');
  }

  /** Asks the server for the PC's situation and reacts to any change. */
  async function refresh() {
    if (refreshing) return;
    refreshing = true;
    try {
      const before = session();
      state = await api.get(`state?pcNumber=${encodeURIComponent(pcNumber)}`);
      connected = true;
      if (!before && session()) {
        lastTick = now();
        log(`${pcNumber}: ${state.activeSession.student?.name || 'a student'} signed in (${state.activeSession.sessionType})`);
      } else if (before && !session()) {
        log(`${pcNumber}: session ended`);
      }
      syncHostsBlock();
      syncScreen();
    } catch (error) {
      connected = false;
      log(`${pcNumber}: lab server not reachable (${friendly(error.message)})`);
      syncScreen();
    } finally {
      refreshing = false;
    }
  }

  async function login(username, password) {
    try {
      await api.post('login', { pcNumber, username, password });
      await refresh();
      return { ok: true };
    } catch (error) {
      return { ok: false, message: friendly(error.message) };
    }
  }

  async function logout() {
    try {
      await api.post('logout', { pcNumber });
      await refresh();
      return { ok: true };
    } catch (error) {
      return { ok: false, message: friendly(error.message) };
    }
  }

  /** One look at the screen: report it, and close blocked programs during an exam. */
  async function activityTick() {
    if (!session()) return null;
    const t = now();
    const elapsedSeconds = (t - lastTick) / 1000;
    lastTick = t;

    let snapshot;
    try {
      snapshot = await collect();
    } catch (error) {
      log(`${pcNumber}: could not read the open programs (${error.message})`);
      return null;
    }

    const report = buildReport({ snapshot, elapsedSeconds, idleThresholdSeconds: state?.policy?.idleThresholdSeconds });

    if (isExamSession()) {
      await enforce.closeBlockedApps(snapshot.apps, state?.policy?.blockedApps || [], { mode: enforcement, log });
    }

    try {
      await api.post('activity', { pcNumber, ...report });
    } catch (error) {
      log(`${pcNumber}: activity report failed (${friendly(error.message)})`);
    }
    return report;
  }

  /** What the sign-in screen shows. */
  function viewState() {
    const s = session();
    return {
      pcNumber,
      connected,
      signedIn: Boolean(s),
      student: s?.student ? { name: s.student.name, regNo: s.student.regNo } : null,
      sessionType: s?.sessionType || null,
      since: s?.loginTime || null,
      exam: state?.exam || null,
      serverTime: state?.serverTime || new Date(now()).toISOString()
    };
  }

  function shutdown() {
    if (enforcement === 'on') enforce.clearHostsBlock();
    if (kiosk) kiosk.hide();
  }

  /** At start-up: remove a website block left behind by a crash, then learn the real situation. */
  async function start() {
    if (enforcement === 'on') enforce.clearHostsBlock();
    await refresh();
  }

  return { refresh, login, logout, activityTick, viewState, shutdown, start, get state() { return state; } };
}

module.exports = { createStudentController };
