require('dotenv').config();

const http = require('http');
const app = require('./app');
const connectDB = require('./config/db');
const { initRealtime } = require('./realtime/io');
const { markStaleComputersOffline } = require('./services/hardwareService');
const { startExamClock } = require('./services/examService');
const { MonitoringPolicy } = require('./models');

const missing = ['JWT_SECRET', 'AGENT_API_KEY'].filter((name) => !process.env[name]);
if (missing.length) {
  console.error(`Missing required setting(s) in backend/.env: ${missing.join(', ')}`);
  process.exit(1);
}
if (process.env.JWT_SECRET.length < 16) {
  console.error('JWT_SECRET in backend/.env is too short. Use at least 16 random characters.');
  process.exit(1);
}

const PORT = process.env.PORT || 5000;
const HOST = process.env.HOST || '0.0.0.0';


function startHeartbeatSweep() {
  const sweep = async () => {
    try {
      const policy = await MonitoringPolicy.resolveFor(null);
      const count = await markStaleComputersOffline(policy.heartbeatTimeoutMinutes);
      if (count > 0) {
        console.log(`Heartbeat sweep: marked ${count} computer(s) offline`);
      }
    } catch (err) {
      console.error('Heartbeat sweep failed:', err.message);
    }
  };

  if (String(process.env.HEARTBEAT_SWEEP || 'on').toLowerCase() === 'off') {
    console.log('Heartbeat sweep disabled (HEARTBEAT_SWEEP=off): PCs will not be marked offline automatically');
    return null;
  }

  sweep();
  return setInterval(sweep, 60 * 1000);
}

async function start() {
  try {
    await connectDB();

    const server = http.createServer(app);
    const origins = (process.env.CLIENT_ORIGIN || 'http://localhost:3000')
      .split(',')
      .map((o) => o.trim());

    initRealtime(server, origins);
    const sweepTimer = startHeartbeatSweep();
    const examClockTimer = startExamClock();

    server.listen(PORT, HOST, () => {
      console.log(`SmartLab Guardian API listening on ${HOST}:${PORT} (${process.env.NODE_ENV || 'development'})`);
    });

    const shutdown = (signal) => {
      console.log(`\n${signal} received, shutting down.`);
      if (sweepTimer) clearInterval(sweepTimer);
      clearInterval(examClockTimer);
      server.close(() => process.exit(0));
      // Do not hang forever if a connection refuses to close.
      setTimeout(() => process.exit(1), 10000).unref();
    };

    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('SIGTERM', () => shutdown('SIGTERM'));
  } catch (err) {
    console.error('Failed to start server:', err.message);
    process.exit(1);
  }
}

start();
