/** Autoplay: step through a game (Review) or an engine line (WalkPanel) by itself, at a chosen speed. */
import { useEffect, useRef, useState } from 'react';
import { usePrefs } from './prefs.js';

export const FIRST_MS = 700; // pressing play moves something soon, whatever the speed
const SPEED_MS = { slow: 4500, normal: 2500, fast: 1000 };
const WORD_MS = 300; // 200 words a minute

/** ms before the next move. Slow waits longer when there is more to read. */
export function autoplayDelay(speed, text = '', first = false) {
  if (first) return FIRST_MS;
  const base = SPEED_MS[speed] || SPEED_MS.normal;
  if (speed !== 'slow') return base;
  return Math.max(base, 1500 + WORD_MS * text.split(/\s+/).filter(Boolean).length);
}

const BAD = ['inaccuracy', 'mistake', 'blunder', 'miss'];
/** Does playback stop at this move to play out the better line? Your mistakes, or both sides' when neither is you. */
export const showsBetter = (c, playedUci, mover, you) => !!c && BAD.includes(c.cls) && c.bestLine?.length > 0 && c.bestUci !== playedUci && (!you || mover === you);

/**
 * Plays position i up to n with setI. `text` is the note on screen (slow waits for it). Turning
 * `enabled` off stops it for good, so closing a line or a retry doesn't set the game moving again.
 * `more`: there is one more step after n (setI gets n + 1). `autoStart`: playing from the start.
 * Space toggles it, except in a field or on a focused control.
 */
export function useAutoplay({ i, n, setI, text, enabled = true, more = false, autoStart = false }) {
  const [{ autoplaySpeed: speed }] = usePrefs();
  const [playing, setPlaying] = useState(autoStart);
  const first = useRef(false);
  const on = playing && enabled && (i < n || more);
  const stop = () => setPlaying(false);
  const start = () => { first.current = true; setPlaying(true); };
  const toggle = () => {
    if (playing) { stop(); return; }
    if (!n) return;
    if (i >= n) setI(0);
    start();
  };
  useEffect(() => { if (playing && !on) setPlaying(false); }, [playing, on]);
  useEffect(() => {
    if (!on) return undefined;
    const t = setTimeout(() => { first.current = false; setI(i + 1); }, autoplayDelay(speed, text, first.current));
    return () => clearTimeout(t);
  }, [on, i, speed, text]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const hidden = () => { if (document.hidden) stop(); };
    document.addEventListener('visibilitychange', hidden);
    return () => document.removeEventListener('visibilitychange', hidden);
  }, []);
  useEffect(() => {
    if (!enabled) return undefined;
    const k = (e) => {
      if (e.key !== ' ' || e.repeat || e.target.closest?.('input,textarea,select,button,a,summary,[contenteditable]')) return;
      e.preventDefault(); // or the page scrolls
      toggle();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });
  return { playing: on, toggle, start, stop };
}
