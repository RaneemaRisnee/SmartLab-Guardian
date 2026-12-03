'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const childProcess = require('node:child_process');

/** Microsoft Edge ships with Windows, so it is tried first; Chrome is the fallback. */
function findBrowser(env = process.env, exists = fs.existsSync) {
  const roots = [env['ProgramFiles(x86)'], env.ProgramFiles, env.LOCALAPPDATA].filter(Boolean);
  const candidates = [];
  for (const root of roots) {
    candidates.push({ kind: 'edge', file: path.join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe') });
    candidates.push({ kind: 'chrome', file: path.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe') });
  }
  return candidates.find((c) => exists(c.file)) || null;
}

/**
 * The screen the student sees. Two kinds of window show the same page:
 *  - "lock": a full-screen window that covers the desktop while nobody is signed in;
 *  - "status": a small window with the student's name, session and exam countdown.
 * Only one of them is open at a time, and a watchdog reopens the right one if it is closed.
 */
function createKiosk({ url, browser = findBrowser(), spawn = childProcess.spawn, platform = process.platform, tmp = os.tmpdir(), log = console.log }) {
  let current = null; // { mode, child, alive }
  let wanted = 'none';

  const profile = (mode) => path.join(tmp, `sg-${mode}-profile`);

  function argsFor(mode) {
    const common = ['--no-first-run', '--no-default-browser-check', `--user-data-dir=${profile(mode)}`];
    if (mode === 'lock') {
      return [...common, '--kiosk', url, ...(browser && browser.kind === 'edge' ? ['--edge-kiosk-type=fullscreen'] : [])];
    }
    return [...common, `--app=${url}`, '--window-size=400,300', '--window-position=24,24'];
  }

  function kill(child) {
    if (!child || child.killed) return;
    try {
      if (platform === 'win32') {
        spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      } else {
        child.kill();
      }
    } catch {
      // The window may already be gone.
    }
  }

  function open(mode) {
    const child = spawn(browser.file, argsFor(mode), { stdio: 'ignore', windowsHide: false });
    const entry = { mode, child, alive: true };
    child.on('exit', () => { entry.alive = false; });
    child.on('error', (error) => { entry.alive = false; log(`Could not open the ${mode} screen: ${error.message}`); });
    current = entry;
    log(`Screen: ${mode}`);
  }

  /** Brings the screen in line with what is wanted: "lock", "status" or "none". */
  function ensure(mode) {
    wanted = mode;
    if (!browser) return false;
    if (current && current.mode !== mode) {
      kill(current.child);
      current = null;
    }
    if (mode === 'none') return true;
    if (!current || !current.alive) open(mode);
    return true;
  }

  return { ensure, hide: () => ensure('none'), get wanted() { return wanted; }, get mode() { return current && current.alive ? current.mode : null; }, args: argsFor };
}

module.exports = { createKiosk, findBrowser };
