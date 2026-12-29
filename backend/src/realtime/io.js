const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');

let io = null;

/**
 * Attaches a socket.io server to the running HTTP server. The dashboard uses
 * these events as an instant nudge to refetch - every screen still works on
 * plain REST polling if the websocket cannot connect. Only signed-in staff
 * (a valid JWT in the handshake) may connect, so lab details are not
 * broadcast to anyone who finds the port.
 */
function initRealtime(httpServer, origins) {
  io = new Server(httpServer, {
    cors: { origin: origins, credentials: true }
  });

  io.use((socket, next) => {
    try {
      const token = socket.handshake.auth && socket.handshake.auth.token;
      if (!token) return next(new Error('Authentication required'));
      jwt.verify(token, process.env.JWT_SECRET);
      return next();
    } catch {
      return next(new Error('Invalid or expired token'));
    }
  });

  io.on('connection', (socket) => {
    socket.on('join', (room) => {
      if (typeof room === 'string' && room.length < 64) socket.join(room);
    });
  });

  return io;
}

/** Broadcasts an event to every connected dashboard. Safe before init. */
function emitEvent(event, payload) {
  if (!io) return;
  io.emit(event, payload);
}

module.exports = { initRealtime, emitEvent };
