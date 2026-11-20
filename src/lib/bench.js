/**
 * Time this device: how long the review's fixed-depth search takes here.
 * Three stretches of four consecutive positions (opening, middlegame, late) from your latest long
 * game, searched backwards with two lines exactly as the review does it, to depth 23. The time each
 * depth is first reached gives the cost of depths 19, 21 and 23 from one run.
 */
import { engine } from '../engine/engine.js';
import { allGames, replay } from './games.js';
import { DEPTH_CAP_MS } from './analyze.js';

export const BENCH_DEPTHS = [19, 21, 23];
const START_GAME = { uci: 'e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 f8e7 f1e1 b7b5 a4b3 d7d6 c2c3 e8g8 h2h3 c6a5 b3c2 c7c5 d2d4 d8c7 b1d2 c5d4 c3d4 a5c6 d2b3 a6a5 c1e3 a5a4 b3d2 c8d7 a1c1 c7b7 d1e2 f8e8 d4d5 c6b4 c2b1 e7f8'.split(' ') };

function positions() {
  const g = allGames().find(x => x.you && x.uci?.length >= 36) || allGames().find(x => x.uci?.length >= 36) || START_GAME;
  let fens;
  try { fens = replay(g).fens; } catch { fens = replay(START_GAME).fens; }
  const n = fens.length, out = [];
  for (const at of [10, Math.floor(n / 2), n - 8]) for (let i = 3; i >= 0; i--) out.push(fens[Math.max(1, Math.min(n - 2, at + i))]);
  return out;
}

/** Returns { per: {19: ms, 21: ms, 23: ms}, capped: {…: count}, n, threads, nps } or null if stopped. */
export async function runBench({ onProgress, isCancelled } = {}) {
  if (!(await engine.whenFull())) return { error: 'The full engine is not loaded yet.' };
  const fens = positions(), top = BENCH_DEPTHS[BENCH_DEPTHS.length - 1];
  const sum = {}, capped = {}; let nps = 0, done = 0;
  for (const d of BENCH_DEPTHS) { sum[d] = 0; capped[d] = 0; }
  for (const fen of fens) {
    if (isCancelled?.()) return null;
    let t0 = 0; const at = {};
    const r = await engine.search({ fen, depth: top, movetime: DEPTH_CAP_MS, multipv: 2, tag: 'bench',
      onInfo: (lines) => {
        const now = performance.now(); if (!t0) t0 = now;
        // a depth counts once both lines have it, as the review needs both
        const d = Math.min(...lines.map(l => l.depth || 0), lines.length < 2 ? (lines[0]?.depth || 0) : 99);
        for (const k of BENCH_DEPTHS) if (d >= k && at[k] == null) at[k] = now - t0;
        if (lines[0]?.nps) nps = lines[0].nps;
      } });
    if (!r) return null;
    for (const k of BENCH_DEPTHS) { if (at[k] == null) { capped[k]++; sum[k] += DEPTH_CAP_MS; } else sum[k] += Math.min(at[k], DEPTH_CAP_MS); }
    onProgress?.(++done, fens.length);
  }
  const per = {}; for (const k of BENCH_DEPTHS) per[k] = sum[k] / fens.length;
  return { per, capped, n: fens.length, threads: engine.worker?.threads || 1, nps, when: Date.now() };
}
