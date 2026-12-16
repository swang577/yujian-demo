/** A short two-note chime from WebAudio: no media file, nothing to load past the CSP. */
export type Chime = {
  /** False while the browser has not let this page make sound yet (it needs a click or a key first). */
  allowed: () => boolean;
  /** Call from a user gesture. */
  unlock: () => Promise<boolean>;
  play: () => boolean;
};

export function createChime(): Chime {
  let ctx: AudioContext | null = null;
  const context = () => {
    if (!ctx && typeof window !== 'undefined' && window.AudioContext) ctx = new window.AudioContext();
    return ctx;
  };
  return {
    allowed: () => context()?.state === 'running',
    unlock: async () => {
      try {
        await context()?.resume();
      } catch {
        return false;
      }
      return context()?.state === 'running';
    },
    play: () => {
      const c = context();
      if (!c || c.state !== 'running') return false;
      [880, 1175].forEach((freq, i) => {
        const osc = c.createOscillator();
        const gain = c.createGain();
        const at = c.currentTime + i * 0.18;
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.25, at);
        gain.gain.exponentialRampToValueAtTime(0.001, at + 0.35);
        osc.connect(gain).connect(c.destination);
        osc.start(at);
        osc.stop(at + 0.36);
      });
      return true;
    },
  };
}
