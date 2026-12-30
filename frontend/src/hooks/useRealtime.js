import { useEffect, useRef } from 'react';
import { subscribe } from '../realtime/socket';

/**
 * Runs `handler` whenever the server pushes `event`. The latest handler is
 * always used, so callers can pass an inline function without re-subscribing.
 */
export function useRealtime(event, handler) {
  const latest = useRef(handler);
  latest.current = handler;

  useEffect(() => subscribe(event, (payload) => latest.current(payload)), [event]);
}
