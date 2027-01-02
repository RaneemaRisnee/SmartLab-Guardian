/**
 * Tests for the lab-PC agent's own logic. No server, no Windows and no real USB needed:
 *   node agent/tests/unit.js
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
