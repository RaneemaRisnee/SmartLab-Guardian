'use strict';

const fs = require('node:fs');
const { execFile } = require('node:child_process');

const BEGIN = '# >>> SmartLab Guardian exam block (removed automatically when the exam ends)';
const END = '# <<< SmartLab Guardian exam block';

/** True when a program's name or window title contains any blocked text, ignoring capital letters. */
function matchesBlocked(app, blockedList) {
  const text = `${app.name} ${app.title || ''}`.toLowerCase();
  return blockedList.some((b) => b && text.includes(String(b).toLowerCase()));
}

function blockedAppsIn(apps, blockedList) {
  if (!blockedList || !blockedList.length) return [];
  return apps.filter((app) => matchesBlocked(app, blockedList));
}

function defaultKill(name, platform = process.platform) {
  return new Promise((resolve) => {
    if (platform === 'win32') {
      execFile('taskkill', ['/IM', `${name}.exe`, '/F'], { windowsHide: true }, (error) => resolve(!error));
    } else {
      execFile('pkill', ['-x', name], (error) => resolve(!error));
    }
  });
}

/**
 * Closes every blocked program found. `mode` is "on" (really close them),
 * "log" (only say what would be closed, for trying it out) or "off".
 * Returns the program names it acted on.
 */
async function closeBlockedApps(apps, blockedList, { mode = 'on', kill = defaultKill, log = console.log } = {}) {
  if (mode === 'off') return [];
  const hits = [...new Set(blockedAppsIn(apps, blockedList).map((a) => a.name))];
  for (const name of hits) {
    if (mode === 'log') {
      log(`ENFORCEMENT (log only): would close ${name}`);
    } else {
      const closed = await kill(name);
      log(`ENFORCEMENT: ${closed ? 'closed' : 'could not close'} ${name}`);
    }
  }
  return hits;
}

function hostsPath(env = process.env, platform = process.platform) {
  if (env.HOSTS_FILE) return env.HOSTS_FILE;
  return platform === 'win32' ? 'C:\\Windows\\System32\\drivers\\etc\\hosts' : '/etc/hosts';
}

/** "https://www.Facebook.com/home" -> "facebook.com". Returns null for anything that is not a plain domain. */
function cleanDomain(value) {
  const host = String(value || '').trim().toLowerCase().replace(/^[a-z]+:\/\//, '').split(/[/?#:]/)[0].replace(/^www\./, '');
  return /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(host) && host.includes('.') ? host : null;
}

function withoutBlock(text) {
  const lines = text.split(/\r?\n/);
  const out = [];
  let inside = false;
  for (const line of lines) {
    if (line.startsWith('# >>> SmartLab Guardian exam block')) { inside = true; continue; }
    if (inside && line.startsWith('# <<< SmartLab Guardian exam block')) { inside = false; continue; }
    if (!inside) out.push(line);
  }
  // Drop blank lines the block left behind at the end.
  while (out.length && out[out.length - 1] === '') out.pop();
  return out.join('\r\n') + '\r\n';
}

/** Makes the listed websites unreachable on this PC by pointing them at itself in the hosts file. */
function applyHostsBlock(domains, file = hostsPath()) {
  try {
    const clean = [...new Set((domains || []).map(cleanDomain).filter(Boolean))];
    const current = fs.readFileSync(file, 'utf8');
    if (!clean.length && !current.includes(BEGIN)) return { ok: true, domains: [] };
    let next = withoutBlock(current);
    if (clean.length) {
      const lines = clean.flatMap((d) => [`127.0.0.1 ${d}`, `127.0.0.1 www.${d}`, `::1 ${d}`, `::1 www.${d}`]);
      next += [BEGIN, ...lines, END].join('\r\n') + '\r\n';
    }
    if (next !== current) fs.writeFileSync(file, next);
    return { ok: true, domains: clean };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

/** Removes our block and leaves every other line in the file alone. */
function clearHostsBlock(file = hostsPath()) {
  try {
    const current = fs.readFileSync(file, 'utf8');
    if (!current.includes(BEGIN)) return { ok: true, changed: false };
    fs.writeFileSync(file, withoutBlock(current));
    return { ok: true, changed: true };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

module.exports = { matchesBlocked, blockedAppsIn, closeBlockedApps, cleanDomain, applyHostsBlock, clearHostsBlock, hostsPath, BEGIN, END };
