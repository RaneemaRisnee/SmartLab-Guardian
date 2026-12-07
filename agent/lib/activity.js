'use strict';

const { execFile } = require('node:child_process');
const fs = require('node:fs');

// Windows: lists the programs that have a window, says which one is in front,
// and how long ago the keyboard or mouse was last used.
const WINDOWS_SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class SgInput {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [StructLayout(LayoutKind.Sequential)] public struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
  [DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref LASTINPUTINFO p);
  public static uint IdleMs() {
    LASTINPUTINFO l = new LASTINPUTINFO();
    l.cbSize = (uint)Marshal.SizeOf(l);
    GetLastInputInfo(ref l);
    return (uint)Environment.TickCount - l.dwTime;
  }
}
"@
$fg = [uint32]0
[void][SgInput]::GetWindowThreadProcessId([SgInput]::GetForegroundWindow(), [ref]$fg)
$apps = @(Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle } | ForEach-Object {
  [pscustomobject]@{ name = $_.ProcessName; title = $_.MainWindowTitle; foreground = ($_.Id -eq $fg) }
})
[pscustomobject]@{ idleSeconds = [math]::Floor([SgInput]::IdleMs() / 1000); apps = $apps } | ConvertTo-Json -Compress -Depth 4
`;

// Windows that belong to Windows itself or to this agent are not "applications the student used".
const IGNORED_PROCESSES = new Set([
  'applicationframehost', 'textinputhost', 'systemsettings', 'searchhost', 'searchapp',
  'startmenuexperiencehost', 'shellexperiencehost', 'lockapp', 'widgets', 'ctfmon'
]);
const IGNORED_TITLES = ['smartlab guardian', 'program manager'];

/** Turns whatever PowerShell printed into a clean list of apps. */
function normalizeSnapshot(raw) {
  const list = Array.isArray(raw?.apps) ? raw.apps : raw?.apps ? [raw.apps] : [];
  const apps = list
    .filter((a) => a && a.name)
    .map((a) => ({ name: String(a.name), title: String(a.title || ''), foreground: Boolean(a.foreground) }))
    .filter((a) => !IGNORED_PROCESSES.has(a.name.toLowerCase()))
    .filter((a) => !IGNORED_TITLES.some((t) => a.title.toLowerCase().includes(t)));
  return { idleSeconds: Math.max(Number(raw?.idleSeconds) || 0, 0), apps };
}

function collectWindows() {
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', WINDOWS_SCRIPT],
      { timeout: 20000, windowsHide: true, maxBuffer: 1024 * 1024 },
      (error, stdout) => {
        if (error) return reject(error);
        try {
          resolve(normalizeSnapshot(JSON.parse(stdout.trim())));
        } catch (parseError) {
          reject(new Error('Could not read the list of open programs'));
        }
      }
    );
  });
}

/**
 * Looks at what is on the screen right now. On a non-Windows PC (or when
 * ACTIVITY_SOURCE_FILE points at a JSON file, which is how this is tested) there
 * is nothing to read, so it reports an empty screen and no idle time.
 */
async function collectSnapshot(env = process.env, platform = process.platform) {
  if (env.ACTIVITY_SOURCE_FILE) {
    return normalizeSnapshot(JSON.parse(fs.readFileSync(env.ACTIVITY_SOURCE_FILE, 'utf8')));
  }
  if (platform === 'win32') return collectWindows();
  return { idleSeconds: 0, apps: [] };
}

/**
 * Converts one look at the screen into what the server wants: which apps are
 * open, how long the front one was in use, and active versus idle seconds.
 * "Idle" means no keyboard or mouse for at least the policy's idle threshold.
 */
function buildReport({ snapshot, elapsedSeconds, idleThresholdSeconds = 300 }) {
  const elapsed = Math.min(Math.max(Math.round(elapsedSeconds), 0), 120);
  const isIdle = snapshot.idleSeconds >= idleThresholdSeconds;

  const byName = new Map();
  for (const app of snapshot.apps) {
    const key = app.name.toLowerCase();
    const seen = byName.get(key);
    // Keep the front window's title when one program has several windows.
    if (!seen || (app.foreground && !seen.foreground)) byName.set(key, app);
  }

  const applications = [...byName.values()].map((app) => ({
    appName: app.name,
    windowTitle: app.title.slice(0, 200),
    durationSeconds: app.foreground && !isIdle ? elapsed : 0
  }));

  return {
    applications,
    activeSeconds: isIdle ? 0 : elapsed,
    idleSeconds: isIdle ? elapsed : 0
  };
}

module.exports = { collectSnapshot, normalizeSnapshot, buildReport, WINDOWS_SCRIPT };
