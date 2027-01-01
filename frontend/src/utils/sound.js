let ctx = null;

/**
 * Plays a short two-tone alert beep with the browser's audio engine, so no
 * sound file is needed. Browsers only allow audio after the user has clicked
 * something on the page; if it is still blocked this quietly does nothing.
 */
export function playAlertSound(preview = false) {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    ctx = ctx || new AudioCtx();
    if (ctx.state === 'suspended') ctx.resume();

    const tone = (frequency, start, length) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, ctx.currentTime + start);
      gain.gain.exponentialRampToValueAtTime(preview ? 0.12 : 0.25, ctx.currentTime + start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + start + length);
      osc.connect(gain).connect(ctx.destination);
      osc.start(ctx.currentTime + start);
      osc.stop(ctx.currentTime + start + length + 0.05);
    };

    tone(880, 0, 0.18);
    tone(660, 0.2, 0.28);
  } catch {
    // Audio is optional; the visual alert is always shown.
  }
}
