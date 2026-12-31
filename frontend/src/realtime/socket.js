import { io } from 'socket.io-client';
import { tokenStore } from '../api/client';

let socket = null;

/** One shared connection for the whole dashboard, opened on first use. */
function getSocket() {
  if (socket) return socket;
  socket = io(import.meta.env.VITE_SOCKET_URL || window.location.origin, {
    // A function, so a reconnect after signing in again always sends the current token.
    auth: (cb) => cb({ token: tokenStore.get() }),
    transports: ['websocket', 'polling'],
    reconnectionDelayMax: 10000
  });
  return socket;
}

/** Listens for a server event. Returns a function that stops listening. */
export function subscribe(event, handler) {
  const s = getSocket();
  s.on(event, handler);
  return () => s.off(event, handler);
}

/** Reports whether the live connection is up. Returns a function that stops listening. */
export function onConnectionChange(handler) {
  const s = getSocket();
  const up = () => handler(true);
  const down = () => handler(false);
  s.on('connect', up);
  s.on('disconnect', down);
  s.on('connect_error', down);
  handler(s.connected);
  return () => {
    s.off('connect', up);
    s.off('disconnect', down);
    s.off('connect_error', down);
  };
}

/** Closes the connection (used on sign-out so the next user gets a fresh one). */
export function disconnectSocket() {
  if (socket) {
    socket.disconnect();
    socket = null;
  }
}
