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

