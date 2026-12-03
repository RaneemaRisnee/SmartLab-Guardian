'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const PAGE = path.join(__dirname, '..', 'public', 'lock.html');
const SECURITY_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src data:"
};

function readJson(req, limit = 4096) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) { reject(new Error('Request too large')); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { reject(new Error('Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

/**
 * The little web server that runs on the lab PC itself and shows the sign-in
 * screen. It only listens on this PC (127.0.0.1) and answers only to the names
 * "localhost" and "127.0.0.1", so no other computer, and no web page that tricks
 * the browser into a different name, can use it. The shared agent key never
 * leaves the agent: the page asks the agent, and the agent asks the server.
 */
function createUiServer({ getState, login, logout, port, host = '127.0.0.1' }) {
  const server = http.createServer(async (req, res) => {
    const send = (status, body, type = 'application/json') => {
      res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': type });
      res.end(type === 'application/json' ? JSON.stringify(body) : body);
    };

    const hostName = String(req.headers.host || '').split(':')[0].toLowerCase();
    if (hostName !== 'localhost' && hostName !== '127.0.0.1') return send(403, { error: 'Forbidden' });

    const url = new URL(req.url, 'http://localhost');
    try {
      if (req.method === 'GET' && url.pathname === '/') return send(200, fs.readFileSync(PAGE, 'utf8'), 'text/html; charset=utf-8');
      if (req.method === 'GET' && url.pathname === '/api/state') return send(200, getState());
      if (req.method === 'POST' && url.pathname === '/api/login') {
        const { username, password } = await readJson(req);
        if (!username || !password) return send(400, { ok: false, message: 'Enter your registration number and password.' });
        return send(200, await login(String(username), String(password)));
      }
      if (req.method === 'POST' && url.pathname === '/api/logout') return send(200, await logout());
      return send(404, { error: 'Not found' });
    } catch (error) {
      return send(500, { ok: false, message: error.message });
    }
  });

  return {
    start: () => new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => resolve(server.address().port));
    }),
    stop: () => new Promise((resolve) => server.close(() => resolve())),
    server
  };
}

module.exports = { createUiServer };
