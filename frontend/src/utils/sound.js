let ctx = null;

/**
 * Plays a short two-tone alert beep with the browser's audio engine, so no
 * sound file is needed. Browsers only allow audio after the user has clicked
 * something on the page; if it is still blocked this quietly does nothing.
 */
