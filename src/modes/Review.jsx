/**
 * Review: your saved games (played here or imported), a chess.com-style game review for each
 * (accuracy, estimated rating, move classes, eval graph, key moments, retry your mistakes), and
 * insights across every reviewed game.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Chess } from 'chess.js';
import Board from '../ui/Board.jsx';
import { Stage, useStage, EvalBar, MoveList, EvalGraph, ClsDot, Progress, Spinner, Seg, Sheet, Stat, PlayButton, SpeedSeg, fmtScore } from '../ui/kit.jsx';
import { allGames, subscribeGames, getGame, deleteGame, importPgnText, fetchChessCom, fetchLichess, gamePgn, replay, resultFor } from '../lib/games.js';
import { analyzeGame, classified, gameRatings, reviewDepth, needsDeepening } from '../lib/analyze.js';
import { CLASSES, CLASS_ORDER, winPct, cpOf, phaseOf, phaseAccuracy, PHASES } from '../lib/review.js';
import { loadBook, openingOf, bookReady } from '../lib/book.js';
import { lineSan, uciOf, uciToSan } from '../lib/chessutil.js';
import { explainMove, missedGain } from '../lib/coach.js';
import { WalkPanel, walkBoard, makeWalk } from '../ui/LineWalk.jsx';
import { engine } from '../engine/engine.js';
import { useLiveEval, useEngineStatus } from '../engine/useEngine.js';
import { usePrefs } from '../lib/prefs.js';
import { useAutoplay, showsBetter } from '../lib/autoplay.js';
import { href, go } from '../lib/router.js';
import { moveSound } from '../lib/sound.js';
import { NavButtons } from './Play.jsx';
import Insights from './Insights.jsx';
import QueueCard from './QueueCard.jsx';
import HumanMove from '../ui/HumanMove.jsx';
import { voice } from '../lib/voice.js';
import { mistakeKind } from '../lib/plan.js';
import { promote, pause, enqueue, useQueue } from '../lib/reviewQueue.js';
import { reviewEngine } from '../lib/analyze.js';

const useGames = () => useSyncExternalStore(subscribeGames, allGames);

export default function Review({ route }) {
  const sub = route.parts[1];
  if (sub === 'game' && route.parts[2]) return <GameReview key={route.parts[2]} id={decodeURIComponent(route.parts[2])} auto={!!route.query.analyze} startPly={route.query.ply != null ? Number(route.query.ply) : null} />;
  if (sub === 'import') return <Import />;
  if (sub === 'insights') return <Insights />;
  return <GameList />;
}

// ------------------------------------------------------------------ list

const SRC = { bot: 'vs bot', watch: 'bots', import: 'PGN', chesscom: 'chess.com', lichess: 'Lichess' };

function GameList() {
  const games = useGames();
  const [filter, setFilter] = useState('all');
  const [shown, setShown] = useState(60);
  const list = games.filter(g => filter === 'all' || (filter === 'here' ? g.source === 'bot' : filter === 'imported' ? ['import', 'chesscom', 'lichess'].includes(g.source) : g.source === 'watch'));
  const pending = games.filter(g => g.you && !g.review?.summary).length;
  return (
    <div className="page fade-up space-y-5">
      <div className="flex items-end justify-between flex-wrap gap-3">
        <div>
          <h1 className="h-title">Review</h1>
          <p className="muted mt-1">Every game you play here, plus the ones you import. Stockfish reviews each move.</p>
        </div>
        <div className="flex gap-2">
          <a className="btn" href="#/review/insights">Insights</a>
          <a className="btn btn-primary" href="#/review/import">Import games</a>
        </div>
      </div>
      <QueueCard />
      <Seg value={filter} onChange={setFilter} options={[['all', 'All'], ['here', 'Played here'], ['imported', 'Imported'], ['watch', 'Bot games']]} />
      {!list.length ? (
        <div className="panel panel-pad text-center">
          <p className="muted">No games yet.</p>
          <div className="flex gap-2 justify-center mt-3"><a className="btn btn-primary" href="#/play">Play a game</a><a className="btn" href="#/review/import">Import from chess.com</a></div>
        </div>
      ) : (
        <div className="panel p-2 divide-y divide-ink-800">
          {list.slice(0, shown).map(g => <GameRow key={g.id} g={g} />)}
        </div>
      )}
      {list.length > shown && <button className="btn btn-block" onClick={() => setShown(n => n + 100)}>Show more ({list.length - shown} older)</button>}
      {pending > 0 && <p className="text-xs text-ink-400">{pending} of your games haven't been reviewed yet. Open one, or press Review all above.</p>}
    </div>
  );
}

export function GameRow({ g }) {
  const res = g.you ? resultFor(g, g.you) : null;
  const acc = g.review?.summary?.acc;
  const yourAcc = g.you && acc ? acc[g.you] : null;
  const opp = g.you === 'w' ? `${g.black}${g.blackElo ? ` (${g.blackElo})` : ''}` : g.you === 'b' ? `${g.white}${g.whiteElo ? ` (${g.whiteElo})` : ''}` : `${g.white} – ${g.black}`;
  const op = g.review?.summary?.opening?.name;
  const lite = g.review?.summary && !g.review.flavor?.startsWith('full');
  return (
    <a href={href(`/review/game/${encodeURIComponent(g.id)}`)} className="row-link">
      <span className={`w-9 h-9 rounded-xl flex items-center justify-center text-sm font-bold shrink-0 ${res === 'win' ? 'bg-emerald-500/20 text-emerald-300' : res === 'loss' ? 'bg-rose-500/20 text-rose-300' : 'bg-ink-700 text-ink-200'}`}>
        {res === 'win' ? 'W' : res === 'loss' ? 'L' : res === 'draw' ? '½' : g.result === '*' ? '·' : g.result.replace('1/2-1/2', '½')}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-white truncate">{g.you ? `vs ${opp}` : opp}</span>
        <span className="block text-xs text-ink-300 truncate">{g.date ? `${g.date.replace(/\./g, '-')} · ` : ''}{SRC[g.source] || g.source} · {Math.ceil(g.uci.length / 2)} moves{op ? ` · ${op}` : ''}</span>
      </span>
      {yourAcc != null ? <span className="text-right shrink-0"><span className="block text-base font-semibold text-white num">{yourAcc.toFixed(1)}</span><span className={`block text-[10px] uppercase tracking-wider ${lite ? 'text-amber-300' : 'text-ink-400'}`}>{lite ? 'rough (lite)' : 'accuracy'}</span></span>
        : g.review && !g.review.summary ? <span className="tag">partly</span> : <span className="tag">new</span>}
    </a>
  );
}

const chanceCache = new WeakMap(); // review object → chances (worked out once per review)
function chancesOf(cls, game, fens, moves, moverOf) {
  if (!cls || !game.review) return {};
  if (chanceCache.has(game.review)) return chanceCache.get(game.review);
  {
    const out = {};
    cls.cls.forEach((c, i) => {
      if (!['excellent', 'good'].includes(c.cls) || (game.you && moverOf(i) !== game.you)) return;
      const lines = (game.review?.positions?.[i]?.lines || []).filter(l => l?.pv?.[0]);
      if (!lines[0] || lines[0].mate != null) return;
      const near = lines.filter(l => l.mate == null && Math.abs(l.cp - lines[0].cp) <= 25).map(l => l.pv);
      try { const m = missedGain(fens[i], uciOf(moves[i]), c.afterLine, near); if (m) out[i] = m; } catch { /* odd line */ }
    });
    chanceCache.set(game.review, out);
    return out;
  }
}

// ------------------------------------------------------------------ import

function Import() {
  const [prefs, setPrefs] = usePrefs();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState(null);
  const [added, setAdded] = useState([]);
  const [months, setMonths] = useState(1);
  const done = (r, where) => {
    setMsg({ ok: true, text: `${r.added} game${r.added === 1 ? '' : 's'} added${r.skipped ? `, ${r.skipped} already here` : ''}${where ? ` from ${where}` : ''}.${r.dropped ? ` ${r.dropped} older ones didn't fit on this device.` : ''}${r.errors?.length ? ` ${r.errors.length} couldn't be read.` : ''}` });
    setAdded(r.games || []);
  };
  async function run(kind) {
    setBusy(kind); setMsg(null);
    try {
      if (kind === 'chesscom') done(await fetchChessCom(prefs.chesscom, months), 'chess.com');
      else if (kind === 'lichess') done(await fetchLichess(prefs.lichess), 'Lichess');
      else { done(importPgnText(text, 'import', [prefs.chesscom, prefs.lichess])); setText(''); }
    } catch (e) { setMsg({ ok: false, text: e.message || String(e) }); }
    setBusy(null);
  }
  const onFile = async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setText(await f.text());
  };
  return (
    <div className="page fade-up space-y-5 max-w-3xl">
      <div>
        <a href="#/review" className="text-sm text-ink-300">← Review</a>
        <h1 className="h-title mt-1">Import games</h1>
      </div>
      <section className="panel panel-pad space-y-3">
        <div className="h-sec">chess.com</div>
        <p className="text-sm text-ink-300">Your recent games straight from chess.com's public archive. No login, nothing is sent anywhere else.</p>
        <div className="flex gap-2 flex-wrap">
          <input type="text" className="flex-1 min-w-[180px]" placeholder="chess.com username" value={prefs.chesscom} autoCapitalize="none" autoCorrect="off"
            onChange={(e) => setPrefs({ chesscom: e.target.value.trim() })} />
          <Seg value={months} onChange={setMonths} options={[[1, 'This month'], [3, '3 months']]} />
          <button className="btn btn-primary" disabled={!prefs.chesscom || busy} onClick={() => run('chesscom')}>{busy === 'chesscom' ? <Spinner /> : null}Fetch</button>
        </div>
      </section>
      <section className="panel panel-pad space-y-3">
        <div className="h-sec">Lichess</div>
        <div className="flex gap-2">
          <input type="text" className="flex-1" placeholder="Lichess username" value={prefs.lichess} autoCapitalize="none" autoCorrect="off"
            onChange={(e) => setPrefs({ lichess: e.target.value.trim() })} />
          <button className="btn" disabled={!prefs.lichess || busy} onClick={() => run('lichess')}>{busy === 'lichess' ? <Spinner /> : null}Fetch last 40</button>
        </div>
      </section>
      <section className="panel panel-pad space-y-3">
        <div className="h-sec">Paste PGN</div>
        <p className="text-sm text-ink-300">On chess.com: open a game → Share → PGN → copy. Several games at once are fine.</p>
        <textarea rows={8} className="w-full font-mono text-sm" placeholder={'[Event "Live Chess"]\n...\n1. e4 e5 2. Nf3 ...'} value={text} onChange={(e) => setText(e.target.value)} />
        <div className="flex gap-2 items-center">
          <button className="btn btn-primary" disabled={!text.trim() || busy} onClick={() => run('pgn')}>Import</button>
          <label className="btn cursor-pointer">Open a .pgn file<input type="file" accept=".pgn,text/plain,application/x-chess-pgn" className="hidden" onChange={onFile} /></label>
        </div>
      </section>
      {msg && <div className={`verdict ${msg.ok ? 'v-good' : 'v-bad'}`}><div className="text-sm text-white">{msg.text}</div></div>}
      {added.length > 0 && (
        <div className="panel p-2 divide-y divide-ink-800">
          {added.slice(0, 30).map(g => <GameRow key={g.id} g={g} />)}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ one game

function explain(c, move, fenBefore, bestSan, mover) {
  const who = mover === 'w' ? 'White' : 'Black';
  const pct = (x) => `${Math.round(x)}%`;
  switch (c.cls) {
    case 'brilliant': return `A brilliant sacrifice: ${move.san} gives up material, and it works.`;
    case 'great': return `The only move that punishes the opponent's mistake.`;
    case 'best': return `The engine's top choice.`;
    case 'excellent': return `Nearly as good as the best move (${bestSan}).`;
    case 'good': return `A decent move; ${bestSan} was a bit stronger.`;
    case 'book': return `A known opening move.`;
    case 'inaccuracy': return `${bestSan} was better. ${who}'s winning chances slip from ${pct(c.wBest)} to ${pct(c.wAfter)}.`;
    case 'mistake': return `${bestSan} was much better. ${who}'s winning chances drop from ${pct(c.wBest)} to ${pct(c.wAfter)}.`;
    case 'miss': return c.mateIn > 0 ? `A missed mate: ${bestSan} forced checkmate. Winning chances after ${move.san}: ${pct(c.wAfter)}.`
      : `A missed chance: the last move was a mistake and ${bestSan} punished it. ${who}'s winning chances go from ${pct(c.wBest)} to ${pct(c.wAfter)}.`;
    case 'blunder': return `A blunder. ${bestSan} kept ${pct(c.wBest)} winning chances; after ${move.san} it's ${pct(c.wAfter)}.`;
    default: return '';
  }
}

const moverAt = (fens, i) => ((i % 2 === 0) === (fens[0].split(' ')[1] === 'w') ? 'w' : 'b');

/** What the coach says about the move that led to ply `cur`: { bestSan, said, chance, better (the
 * better line, for startWalk), stop (playback plays that line out here), text }. */
function coachNote(game, cls, rep, cur) {
  const c = cur > 0 && cls ? cls.cls[cur - 1] : null;
  if (!c || !rep) return null;
  const { fens, moves } = rep;
  const fen = fens[cur - 1], mv = moves[cur - 1], prev = moves[cur - 2], mover = moverAt(fens, cur - 1);
  const bestSan = c.bestUci ? uciToSan(fen, c.bestUci) : null;
  const ex = explainMove(fen, uciOf(mv), { cls: c.cls, drop: c.drop, bestUci: c.bestUci, bestLine: c.bestLine, afterLine: c.afterLine, ply: cur - 1, prevUci: prev ? uciOf(prev) : null, prevCaptured: prev ? !!prev.captured : null, mateIn: c.mateIn, wAfter: c.wAfter });
  const pts = ex.points.length ? ex.points : [explain(c, mv, fen, bestSan, mover)];
  // the coach writes to "you": for the other side's moves (or a game that isn't yours) it names the side
  const said = (game.you && mover === game.you ? pts : pts.map(t => voice(t, mover))).slice(0, 2);
  const chance = chancesOf(cls, game, fens, moves, (i) => moverAt(fens, i))[cur - 1];
  const better = { title: `${['inaccuracy', 'mistake', 'blunder', 'miss'].includes(c.cls) ? 'The better move' : 'The engine move'}: ${bestSan}`, fen, pv: c.bestLine, you: mover, score: game.review.positions[cur - 1]?.lines?.[0], prevUci: prev ? uciOf(prev) : null };
  return { bestSan, said, chance, better, stop: showsBetter(c, uciOf(mv), mover, game.you), text: [...said, chance ? `A chance passed up: ${chance.sans.slice(0, 2).join(' or ')} wins ${chance.what}. ${chance.line}` : ''].join(' ') };
}

/** What the engine is doing under a progress bar, and a way out when the count has stopped moving. */
function EngineLine({ est, stuck, onRetry, onLite }) {
  const name = est.flavor ? (est.flavor.startsWith('full') ? 'full network' : 'lite network') + (est.threads > 1 ? `, ${est.threads} threads` : '') : null;
  return (
    <div className="text-xs space-y-1">
      <div className="text-ink-400">
        Engine: {name ? <span className="text-ink-200">{name}</span> : <span className="text-amber-200">starting…</span>}
        {est.loading ? <span className="text-amber-200"> · downloading the full network (about 75 MB, once){est.progress > 0.005 ? `, ${Math.round(100 * est.progress)}%` : ''}</span> : null}
        {est.error ? <span className="text-rose-300"> · {est.error}</span> : null}
      </div>
      {stuck && (
        <div className="rounded-lg border border-amber-700/60 bg-amber-950/30 px-3 py-2 text-amber-100 space-y-1.5">
          <div>Nothing has happened for 30 seconds. The engine may have stopped on this device.</div>
          <div className="flex flex-wrap gap-2">
            <button className="btn btn-sm" onClick={onRetry}>Try again</button>
            <button className="btn btn-sm" onClick={onLite}>Restart on the lite engine</button>
            <a className="btn btn-sm" href="#/settings">Diagnostics</a>
          </div>
        </div>
      )}
    </div>
  );
}

function GameReview({ id, auto, startPly = null }) {
  const [prefs, setPrefs] = usePrefs();
  const games = useGames();
  const game = games.find(g => g.id === id);
  const stage = useStage({ evalBar: true });
  const q = useQueue();
  const queued = q.progress?.id === id ? q.progress : null;
  const [ply, setPly] = useState(Number.isFinite(startPly) ? startPly : null);
  const [deepTo, setDeepTo] = useState(0); // the depth a hand-started deepening is going to (0: an ordinary review)
  const [flip, setFlip] = useState(false);
  const [prog, setProg] = useState(null); // { done, total }
  const [engineOn, setEngineOn] = useState(false);
  const est = useEngineStatus();
  // watchdog: a review whose count has not moved for 30 s is stuck (the engine died or never started)
  const [stuck, setStuck] = useState(false);
  const liveProg = prog || queued;
  useEffect(() => {
    setStuck(false);
    if (!liveProg) return undefined;
    const t = setTimeout(() => setStuck(true), 30000);
    return () => clearTimeout(t);
  }, [liveProg?.done, liveProg?.total, !!liveProg]); // eslint-disable-line react-hooks/exhaustive-deps
  const [retry, setRetry] = useState(null); // { list: [moveIdx], i, status, tried }
  const [walk, setWalk] = useState(null);
  const [walkI, setWalkI] = useState(0);
  const [detour, setDetour] = useState(false); // playback opened this line, and resumes after it
  const startWalk = (w) => { setWalk(makeWalk(w)); setWalkI(0); setDetour(false); };
  const [confirmDel, setConfirmDel] = useState(false);
  const [copied, setCopied] = useState(false);
  const [bookOk, setBookOk] = useState(bookReady());
  const cancelled = useRef(false);
  useEffect(() => { loadBook().then(() => setBookOk(true)); }, []);

  const rep = useMemo(() => (game ? replay(game) : null), [game]);
  const full = !!game?.review?.summary;
  const cls = useMemo(() => (full && bookOk ? classified(game) : full ? classified(game) : null), [game, full, bookOk]);
  const phases = useMemo(() => { try { return cls ? phaseAccuracy(cls.cls ?? cls, cls.fens ?? replay(game).fens) : null; } catch { return null; } }, [cls, game]);

  // analyze(): a fresh review at the Settings time; analyze({ depth }): take this review to a depth
  async function analyze(opt) {
    const depth = opt && typeof opt === 'object' && opt.depth ? opt.depth : 0;
    setDeepTo(depth);
    cancelled.current = false;
    pause(); // the background queue steps aside; this game is next for it anyway
    setProg({ done: 0, total: rep.fens.length });
    await analyzeGame(id, { ms: prefs.analysisTime, depth, onProgress: (done, total) => setProg({ done, total }), isCancelled: () => cancelled.current });
    setProg(null);
  }
  useEffect(() => {
    if (game && !full && (auto || game.review?.partial)) analyze();
    else if (game && !full && game.you) { enqueue([id], { front: true }); promote(id); }
    return () => { cancelled.current = true; engine.cancel(['review']); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const len = rep?.moves.length || 0;
  const cur = ply == null ? 0 : Math.min(ply, len);
  // the coach's note on this move: worked out once per move, not on every engine update
  const coach = useMemo(() => coachNote(game, cls, rep, cur), [game, cls, rep, cur]);
  // playback stops at your mistakes, plays out the better line once, then carries on from the same move
  const [shownAt, setShownAt] = useState(null);
  useEffect(() => { setShownAt(null); }, [cur]);
  const lineDue = !!coach?.stop && shownAt !== cur;
  const advance = (p) => {
    if (p !== cur + 1 || !lineDue) { setPly(p); return; }
    setShownAt(cur);
    startWalk(coach.better);
    setDetour(true);
  };
  const play = useAutoplay({ i: cur, n: len, setI: advance, more: lineDue, text: coach?.text, enabled: !!game && !retry && !walk && !confirmDel });
  // going somewhere by hand: playback stops and an open line closes
  const jump = (p) => { play.stop(); setWalk(null); setPly(Math.max(0, Math.min(len, p))); };
  useEffect(() => {
    const k = (e) => {
      if (e.target.closest?.('input,textarea') || retry || walk) return;
      if (e.key === 'ArrowLeft') { play.stop(); setPly(p => Math.max(0, (p ?? 0) - 1)); }
      if (e.key === 'ArrowRight') { play.stop(); setPly(p => Math.min(len, (p ?? 0) + 1)); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [len, retry, walk]); // eslint-disable-line react-hooks/exhaustive-deps

  const retryFen = retry ? rep.fens[retry.list[retry.i]] : null;
  // no live search while the game plays: restarting it on every move would make playback stutter
  const live = useLiveEval(retry ? retryFen : rep?.fens[cur], { on: engineOn && !prog && !play.playing && !(walk && detour), multipv: 3, movetime: 6000, tag: 'eval' });

  if (!game) return <div className="page"><div className="panel panel-pad text-center"><p className="muted mb-3">Game not found.</p><a href="#/review" className="btn">Back</a></div></div>;

  const { fens, moves } = rep;
  const moverOf = (i) => moverAt(fens, i);
  const you = game.you || 'w';
  const orientation = (you === 'w') !== flip ? 'white' : 'black';
  const sum = game.review?.summary;
  const posLine = (i) => {
    const p = game.review?.positions?.[i];
    if (!p) return null;
    if (p.terminal != null) return p.terminal === 0 ? { cp: 0 } : { mate: 0, cp: p.terminal };
    return p.lines[0];
  };
  const moveNo = (i) => `${fens[i].split(' ')[5]}${fens[i].split(' ')[1] === 'w' ? '.' : '…'}`;
  const wins = full ? fens.map((_, i) => winPct(cpOf(posLine(i)))) : [];
  const marks = cls ? cls.cls.map((c, i) => ({ ply: i + 1, cls: c.cls })).filter(m => ['blunder', 'mistake', 'miss', 'brilliant', 'great'].includes(m.cls)) : [];
  const c = cur > 0 && cls ? cls.cls[cur - 1] : null;
  const mv = cur > 0 ? moves[cur - 1] : null;
  const bestSan = coach?.bestSan;
  const bad = c && ['inaccuracy', 'mistake', 'blunder', 'miss'].includes(c.cls);
  const arrows = [];
  // The engine's move, in blue, on every move that wasn't it (chess.com does the same): a move can be
  // "excellent" and still have passed up something worth seeing. A second choice the engine rates
  // practically level (within 0.25 of a pawn) is drawn fainter, since which of two such moves comes
  // first is down to search noise.
  const playedUci = mv ? uciOf(mv) : null;
  const engLines = cur > 0 ? (game.review?.positions?.[cur - 1]?.lines || []).filter(l => l?.pv?.[0]) : [];
  const alt = engLines[1] && engLines[0] && engLines[0].mate == null && engLines[1].mate == null && Math.abs(engLines[0].cp - engLines[1].cp) <= 25 ? engLines[1] : null;
  const notBest = !!(c && c.bestUci && playedUci !== c.bestUci);
  if (!retry && notBest) {
    arrows.push({ from: c.bestUci.slice(0, 2), to: c.bestUci.slice(2, 4), color: 'rgba(56,189,248,.9)' });
    if (alt && alt.pv[0] !== playedUci) arrows.push({ from: alt.pv[0].slice(0, 2), to: alt.pv[0].slice(2, 4), color: 'rgba(56,189,248,.45)' });
  }
  if (!retry && bad && c.afterLine?.[0]) arrows.push({ from: c.afterLine[0].slice(0, 2), to: c.afterLine[0].slice(2, 4), color: 'rgba(244,63,94,.75)' });
  if (engineOn && live.lines[0]?.pv?.[0] && !retry) { const u = live.lines[0].pv[0]; arrows.push({ from: u.slice(0, 2), to: u.slice(2, 4), color: 'rgba(167,139,250,.85)' }); }
  // moves of yours that were fine but passed up material the engine's line wins (a trapped piece, a free pawn or two)
  const chances = chancesOf(cls, game, fens, moves, moverOf);
  const chance = coach?.chance;
  const keyMoments = cls ? cls.cls.map((x, i) => ({ ...x, i })).filter(x => (!game.you || moverOf(x.i) === game.you) && ['blunder', 'mistake', 'miss', 'brilliant', 'great'].includes(x.cls)) : [];
  const moments = [...keyMoments, ...Object.entries(chances).map(([i, m]) => ({ i: Number(i), chance: m }))].sort((x, y) => x.i - y.i);
  const retryable = cls ? cls.cls.map((x, i) => ({ ...x, i })).filter(x => (!game.you || moverOf(x.i) === game.you) && ['blunder', 'mistake', 'miss'].includes(x.cls)).map(x => x.i) : [];

  // ---- retry
  async function onRetryMove({ from, to, promotion }) {
    if (!retry || retry.status !== 'play') return false;
    const idx = retry.list[retry.i];
    const g = new Chess(fens[idx]);
    let m;
    try { m = g.move({ from, to, promotion }); } catch { return false; }
    moveSound(m, g.inCheck());
    const u = uciOf(m);
    const ref = cls.cls[idx];
    const played = uciOf(moves[idx]);
    if (u === ref.bestUci) { setRetry(r => ({ ...r, status: 'right', tried: { uci: u, san: m.san, fen: g.fen() } })); return true; }
    if (u === played) { setRetry(r => ({ ...r, status: 'wrong', tried: { uci: u, san: m.san, fen: g.fen(), same: true } })); return true; }
    setRetry(r => ({ ...r, status: 'checking', tried: { uci: u, san: m.san, fen: g.fen() } }));
    let wAfter;
    if (g.isCheckmate()) wAfter = 100;
    else {
      const r = await engine.search({ fen: g.fen(), movetime: 700, tag: 'retry', preempt: true });
      const sgn = moverOf(idx) === 'w' ? 1 : -1;
      wAfter = winPct(sgn * cpOf(r?.lines?.[0]));
    }
    const ok = ref.wBest - wAfter <= 4;
    setRetry(rr => (rr && rr.status === 'checking' ? { ...rr, status: ok ? 'right' : 'wrong', tried: { ...rr.tried, wAfter } } : rr));
    return true;
  }
  const retryIdx = retry ? retry.list[retry.i] : null;

  const boardFen = retry ? (retry.tried?.fen ? retry.tried.fen : fens[retryIdx]) : fens[cur];
  const boardLast = retry ? (retry.tried ? { from: retry.tried.uci.slice(0, 2), to: retry.tried.uci.slice(2, 4) } : retryIdx > 0 ? moves[retryIdx - 1] : null) : mv;
  const wb = walk ? walkBoard(walk, walkI) : null;
  const retryArrows = retry?.showBest ? [{ from: cls.cls[retryIdx].bestUci.slice(0, 2), to: cls.cls[retryIdx].bestUci.slice(2, 4), color: 'rgba(16,185,129,.85)' }] : [];

  // Portrait: a reviewed game opens on the report alone (no board), the way chess.com's does.
  const reportOnly = stage.portrait && full && !!sum && cur === 0 && !retry && !walk && !prog && !play.playing;
  const nav = (
    <div className="flex flex-wrap items-center gap-2">
      <div className="[flex:99_1_280px]"><NavButtons ply={cur} len={len} jump={jump} extra={<>
        {!walk && <PlayButton auto={play} disabled={!len} className="!w-16" />}
        <button className="ibtn" onClick={() => setFlip(f => !f)} aria-label="Flip">⇅</button>
      </>} /></div>
      {!walk && <SpeedSeg className="grow" />}
    </div>
  );
  return (
    <Stage stage={stage} hideBoard={reportOnly}
      top={<Strip game={game} color={orientation === 'white' ? 'b' : 'w'} sum={sum} />}
      bottom={<Strip game={game} color={orientation === 'white' ? 'w' : 'b'} sum={sum} />}
      evalBar={<EvalBar height={stage.size} orientation={orientation} line={engineOn && live.lines[0] ? live.lines[0] : posLine(retry ? retryIdx : cur)} />}
      board={
        wb ? <Board fen={wb.fen} orientation={orientation} size={stage.size} lastMove={wb.lastMove} arrows={wb.arrows} /> : (
        <Board fen={boardFen} orientation={orientation} size={stage.size}
          movable={retry && retry.status === 'play' ? moverOf(retryIdx) : 'none'} onMove={onRetryMove}
          lastMove={boardLast} arrows={retry ? retryArrows : arrows}
          badge={!retry && c && mv ? { sq: mv.to, cls: c.cls } : null} />)
      }
    >
      {stage.portrait && !retry && !walk && !reportOnly && nav}
      {walk ? <WalkPanel walk={walk} i={walkI} setI={setWalkI} onClose={() => setWalk(null)} onEnd={detour ? () => { setWalk(null); play.start(); } : undefined} /> : prog ? (
        <div className="panel panel-pad space-y-2">
          <div className="flex items-center justify-between text-sm"><span className="font-semibold text-white flex items-center gap-2"><Spinner size={14} /> Stockfish is reviewing the game</span><span className="num text-ink-300">{prog.done}/{prog.total}</span></div>
          <Progress value={(prog.done / prog.total) * 100} />
          <div className="text-xs text-ink-400">{deepTo ? `Every position to depth ${deepTo}` : `${(prefs.analysisTime / 1000).toFixed(1)} s per position`}, two lines each. You can leave; it continues where it stopped.</div>
          <EngineLine est={est} stuck={stuck} onRetry={() => { cancelled.current = true; engine.cancel(['review']); setTimeout(() => analyze(), 300); }} onLite={() => { setPrefs({ engine: 'lite' }); location.reload(); }} />
        </div>
      ) : !full && queued ? (
        <div className="panel panel-pad space-y-2">
          <div className="flex items-center justify-between text-sm"><span className="font-semibold text-white flex items-center gap-2"><Spinner size={14} /> Reviewing in the background</span><span className="num text-ink-300">{queued.done}/{queued.total}</span></div>
          <Progress value={(queued.done / Math.max(1, queued.total)) * 100} />
          <div className="text-xs text-ink-400">It carries on while you do other things here, and resumes if you leave.</div>
          <EngineLine est={est} stuck={stuck} onRetry={() => { pause(); setTimeout(() => analyze(), 300); }} onLite={() => { setPrefs({ engine: 'lite' }); location.reload(); }} />
        </div>
      ) : !full ? (
        <div className="panel panel-pad space-y-3">
          <div className="text-white font-semibold">{game.white} vs {game.black}</div>
          <p className="text-sm text-ink-300">Not reviewed yet. Stockfish looks at every position (about {Math.round((fens.length * prefs.analysisTime) / 1000)} s).{game.you && q.pending.includes(id) ? ' It is in the review queue.' : ''}</p>
          <button className="btn btn-primary btn-block" onClick={analyze}>Review this game now</button>
        </div>
      ) : retry ? (
        <RetryPanel retry={retry} setRetry={setRetry} cls={cls} moves={moves} fens={fens} moverOf={moverOf} setPly={setPly} />
      ) : (
        (() => {
          // The report (accuracy, grades, key moments) is the first screen; once you step into
          // the game it folds into one line so the coach's note on the move is what you see.
          const graph = <div className="panel p-2"><EvalGraph wins={wins} marks={marks} ply={cur} onJump={jump} /></div>;
          const retryBtn = retryable.length > 0 && (
            <button className="btn btn-block !border-amber-600/60 !bg-amber-950/40 !text-amber-100" onClick={() => setRetry({ list: retryable, i: 0, status: 'play' })}>
              Retry {game.you ? 'your' : 'the'} mistakes ({retryable.length})
            </button>
          );
          if (cur === 0 && !play.playing) return (
            <>
              <Summary game={game} sum={sum} phases={phases} deepening={queued?.deep ? queued : null} />
              {len > 0 && <button className="btn btn-primary btn-block btn-lg" onClick={() => jump(1)}>Start review ▶</button>}
              {moments.length > 0 && (
                <div className="panel panel-pad">
                  <div className="h-sec mb-2">Key moments{game.you ? ' (yours)' : ''}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {moments.slice(0, 16).map(k => (
                      <button key={k.i} className="btn btn-sm" onClick={() => jump(k.i + 1)}>{k.chance ? <span className="cls-dot" style={{ background: 'rgb(56,189,248)', width: 16, height: 16, fontSize: 9 }}>↗</span> : <ClsDot cls={k.cls} size={16} />}{moveNo(k.i)} {moves[k.i].san}{k.chance ? <span className="text-ink-400 font-normal">· {k.chance.sans[0]} won {k.chance.what}</span> : null}</button>
                    ))}
                  </div>
                </div>
              )}
              {retryBtn}
              {graph}
            </>
          );
          const bar = <SummaryBar game={game} sum={sum} onOpen={() => jump(0)} />;
          const note = (
            <>
          {c && mv && (
            <div className="panel panel-pad fade-up" key={cur}>
              <div className="flex items-center gap-2">
                <ClsDot cls={c.cls} size={22} />
                <span className="font-semibold text-white">{moveNo(cur - 1)} {mv.san}</span>
                <span className="text-sm font-semibold" style={{ color: CLASSES[c.cls].color }}>{CLASSES[c.cls].label}</span>
                {bad && <span className="text-xs text-ink-300 num" title="Winning chances lost compared with the best move">−{Math.round(c.drop)}% win</span>}
                <span className="ml-auto text-sm num text-ink-200" title="Engine evaluation after this move">{fmtScore(posLine(cur))}</span>
              </div>
              {engLines.length > 0 && c.cls !== 'book' && (
                <div className="mt-1.5 text-sm flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="text-sky-300 font-semibold">{notBest ? 'Engine move' : 'You found the engine move'}</span>
                  {engLines.slice(0, notBest ? 2 : 1).map((l, i) => (
                    <span key={i} className={i === 0 ? 'text-white font-semibold num' : 'text-ink-300 num'}>{uciToSan(fens[cur - 1], l.pv[0])} <span className="text-ink-400 font-normal">{fmtScore(l)}</span></span>))}
                  {notBest && <span className="text-ink-400 num">played {mv.san} {fmtScore(posLine(cur))}</span>}
                </div>)}
              {chance && <p className="text-sm text-sky-200 mt-1.5"><span className="font-semibold">A chance passed up:</span> {chance.sans.slice(0, 2).join(' or ')} wins {chance.what}. <span className="text-ink-300 num">{chance.line}</span></p>}
              {coach.said.map((t, i) => <p key={i} className="text-sm text-ink-200 mt-1.5">{t}</p>)}
              {bad && (c.bestLine?.length > 0 || c.afterLine?.length > 0) && (
                <details className="mt-2 text-xs text-ink-300" onToggle={(e) => { if (e.currentTarget.open) play.stop(); }}>
                  <summary className="cursor-pointer select-none text-ink-400 py-1">The lines, and what people play here</summary>
                  {c.bestLine?.length > 0 && <p className="mt-1"><span className="text-emerald-300 font-semibold">Best line</span> {lineSan(fens[cur - 1], c.bestLine, 8)}</p>}
                  {c.afterLine?.length > 0 && <p className="mt-1"><span className="text-rose-300 font-semibold">After {mv.san}</span> {lineSan(fens[cur], c.afterLine, 6)}</p>}
                  {prefs.humanMove !== false && <HumanMove fens={fens.slice(0, cur)} lines={game.review.positions[cur - 1]?.lines} played={uciOf(mv)} lesson={cls && moverOf(cur - 1) === game.you ? mistakeKind(cls, cur - 1) : null} />}
                </details>
              )}
              <div className="flex flex-wrap gap-2 mt-3">
                {chance && chance.pv[0] !== c.bestUci && <button className="btn btn-sm btn-primary" onClick={() => startWalk({ title: `The chance: ${chance.sans[0]} wins ${chance.what}`, fen: fens[cur - 1], pv: chance.pv, you: moverOf(cur - 1), score: engLines.find(l => l.pv[0] === chance.pv[0]), prevUci: cur > 1 ? uciOf(moves[cur - 2]) : null })}>Show {chance.sans[0]}, step by step</button>}
                {notBest && c.bestLine?.length > 0 && <button className={`btn btn-sm ${bad ? 'btn-primary' : ''}`} onClick={() => startWalk(coach.better)}>{bad ? 'Show best line, step by step' : `Show ${bestSan}, step by step`}</button>}
                {bad && c.afterLine?.length > 0 && <button className="btn btn-sm" onClick={() => startWalk({ title: `Why ${mv.san} goes wrong`, fen: fens[cur], pv: c.afterLine, you: moverOf(cur - 1), score: game.review.positions[cur]?.lines?.[0], prevUci: uciOf(mv) })}>Why {mv.san} goes wrong</button>}
                {!bad && c.afterLine?.length > 0 && <button className="btn btn-sm" onClick={() => startWalk({ title: 'How the game should continue', fen: fens[cur], pv: c.afterLine, you: game.you || moverOf(cur - 1), score: game.review.positions[cur]?.lines?.[0], prevUci: uciOf(mv) })}>Show the engine's line from here</button>}
              </div>
            </div>
          )}
            </>
          );
          return stage.portrait
            ? <>{note}{graph}{cur >= len && retryBtn}{bar}</>
            : <>{bar}{graph}{note}{cur >= len && retryBtn}</>;
        })()
      )}

      {!retry && (
        <>
          <div className="panel p-2 flex-1 min-h-[150px] flex flex-col">
            <MoveList sans={moves.map(m => m.san)} cls={cls?.cls.map(x => x.cls)} ply={cur} onJump={jump} startFen={fens[0]} className="flex-1" maxHeight={stage.portrait ? 260 : undefined} />
          </div>
          {engineOn && play.playing && <div className="text-xs text-ink-400">The live engine waits while the game plays.</div>}
          {engineOn && live.lines.length > 0 && (
            <div className="panel p-2.5 space-y-1">
              {live.lines.map((l, i) => (
                <button key={i} className="text-xs text-ink-200 flex gap-2 w-full text-left hover:text-white" onClick={() => startWalk({ title: `Engine line ${i + 1}`, fen: fens[cur], pv: l.pv, you: game.you || (fens[cur].split(' ')[1]), score: l })}><b className="num text-white w-12 shrink-0">{fmtScore(l)}</b><span className="truncate">{lineSan(fens[cur], l.pv, 8)}</span><span className="ml-auto text-emerald-300 shrink-0">step ▸</span></button>
              ))}
              <div className="text-[10px] text-ink-400">depth {live.lines[0].depth}{live.settling && live.depth > live.lines[0].depth ? ` · thinking (${live.depth})…` : live.done ? ' · done' : ''}</div>
            </div>
          )}
          {!stage.portrait && <div className="nav-pin">{nav}</div>}
          <div className="grid grid-cols-3 gap-2">
            <button className={`btn ${engineOn ? 'on' : ''}`} onClick={() => setEngineOn(v => !v)} disabled={!!prog}>Engine</button>
            <a className="btn" href={href('/train/scratch', { fen: fens[cur] })}>Explore</a>
            <button className="btn" onClick={() => { navigator.clipboard?.writeText(gamePgn(game)).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }); }}>{copied ? 'Copied' : 'PGN'}</button>
          </div>
          <div className="flex justify-between">
            <a href="#/review" className="btn btn-quiet btn-sm">← All games</a>
            <div className="flex gap-1">
              {full && <button className="btn btn-quiet btn-sm" onClick={() => analyze()} disabled={!!prog}>Re-analyze</button>}
              {full && game.review.flavor?.startsWith('full') && (() => {
                const have = Math.max(game.review.depth || 0, reviewDepth(game) || 0);
                const want = needsDeepening(game, prefs.reviewDeep || 21) ? (prefs.reviewDeep || 21) : Math.min(27, have + 2);
                if (want <= have) return null;
                return <button className="btn btn-quiet btn-sm" onClick={() => analyze({ depth: want })} disabled={!!prog} title={`Search every position to depth ${want} (it reached ${have}). The report stays as it is until the deeper one is ready.`}>Deepen to depth {want}</button>; })()}
              <button className="btn btn-quiet btn-sm !text-rose-300" onClick={() => setConfirmDel(true)} disabled={!!prog}>Delete</button>
            </div>
          </div>
        </>
      )}
      <Sheet open={confirmDel} onClose={() => setConfirmDel(false)} title="Delete this game?">
        <div className="grid grid-cols-2 gap-2"><button className="btn" onClick={() => setConfirmDel(false)}>Keep</button>
          <button className="btn btn-danger" onClick={() => { deleteGame(id); go('/review'); }}>Delete</button></div>
      </Sheet>
    </Stage>
  );
}

function Strip({ game, color, sum }) {
  const name = color === 'w' ? game.white : game.black;
  const elo = color === 'w' ? game.whiteElo : game.blackElo;
  const acc = sum?.acc?.[color];
  return (
    <div className="strip">
      <div className="who">
        <span className="avatar" style={{ background: color === 'w' ? '#e9e9e9' : '#2b2b2b' }} />
        <span className="text-sm font-semibold text-white truncate">{name}</span>
        {elo && <span className="text-xs text-ink-300">{elo}</span>}
      </div>
      {acc != null && <span className="text-xs text-ink-300">accuracy <b className="text-white num">{acc.toFixed(1)}</b></span>}
    </div>
  );
}

function Summary({ game, sum, phases, deepening }) {
  const rows = ['brilliant', 'great', 'best', 'excellent', 'good', 'book', 'inaccuracy', 'mistake', 'miss', 'blunder'];
  const eng = reviewEngine(game);
  const est = gameRatings(game);
  return (
    <div className="panel panel-pad relative" style={{ paddingTop: 26 }}>
      {eng && <span className={`absolute top-2 right-2 text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded ${eng.full ? 'text-ink-400 bg-ink-800/60' : 'text-amber-200 bg-amber-900/40'}`} title={eng.full ? `Full network, ${eng.ms} ms per position${eng.depth ? `, reaching depth ${eng.depth} on a typical position` : ''}` : 'Reviewed with the lite network: the numbers are rough. Re-analyze once the full engine has loaded.'}>{eng.full ? `full · ${eng.depth ? `depth ${eng.depth}` : eng.ms ? `${(eng.ms / 1000).toFixed(1)} s` : ''}` : 'lite · rough'}</span>}
      <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-3 text-center">
        <div><div className="text-[11px] uppercase tracking-wider text-ink-300 truncate">{game.white}</div><div className="text-3xl font-semibold text-white num">{sum.acc.w?.toFixed(1) ?? '–'}</div></div>
        <div className="text-[11px] uppercase tracking-wider text-ink-400 pb-2">Accuracy</div>
        <div><div className="text-[11px] uppercase tracking-wider text-ink-300 truncate">{game.black}</div><div className="text-3xl font-semibold text-white num">{sum.acc.b?.toFixed(1) ?? '–'}</div></div>
      </div>
      {est.w == null && est.b == null
        ? <div className="text-[11px] text-ink-400 text-center mt-1">No game rating: this game has no player ratings to start from.</div>
        : (
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 text-center mt-1">
        <div className="text-lg font-semibold text-ink-100 num">{est.w ?? '–'}</div>
        <div className="text-[11px] uppercase tracking-wider text-ink-400" title="The way chess.com gives it: the player's own rating, moved up or down by the accuracy. About par at 64 accuracy, several hundred above for a clean game. The opponent does not come into it.">Game rating</div>
        <div className="text-lg font-semibold text-ink-100 num">{est.b ?? '–'}</div>
      </div>)}
      <div className="mt-3 space-y-0.5">
        {rows.map(k => (sum.counts.w[k] || sum.counts.b[k]) ? (
          <div key={k} className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 text-sm">
            <span className="text-right num font-semibold" style={{ color: CLASSES[k].color }}>{sum.counts.w[k]}</span>
            <span className="flex items-center gap-1.5 w-28 justify-center text-ink-200"><ClsDot cls={k} size={16} />{CLASSES[k].label}</span>
            <span className="text-left num font-semibold" style={{ color: CLASSES[k].color }}>{sum.counts.b[k]}</span>
          </div>
        ) : null)}
      </div>
      {phases && PHASES.some(p => phases[p].w || phases[p].b) && (
        <div className="mt-3 pt-3 border-t border-ink-700/60 space-y-1">
          {PHASES.map(p => (phases[p].w || phases[p].b) ? (
            <div key={p} className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 text-sm">
              {['w', 'b'].map((c, k) => { const x = phases[p][c]; return (
                <span key={c} className={`flex items-center gap-1.5 ${k ? 'justify-start order-3' : 'justify-end'}`} title={x ? `${x.n} moves` : 'too few moves in this phase'}>
                  {x ? <><ClsDot cls={x.grade} size={16} /><span className="num font-semibold" style={{ color: CLASSES[x.grade].color }}>{x.acc.toFixed(0)}</span></> : <span className="text-ink-500">–</span>}
                </span>); })}
              <span className="w-28 text-center text-ink-200 capitalize order-2">{p}</span>
            </div>
          ) : null)}
        </div>
      )}
      {sum.opening && <div className="text-xs text-ink-300 mt-3 text-center">{sum.opening.eco} · {sum.opening.name}</div>}
      {deepening && <div className="text-xs text-ink-400 mt-2 text-center flex items-center justify-center gap-2"><Spinner size={12} /> Going deeper in the background: depth {deepening.deep}, {deepening.done} of {deepening.total} positions</div>}
    </div>
  );
}

/** The report in one line while you step through the game; tap it to go back to the report. */
function SummaryBar({ game, sum, onOpen }) {
  const side = (c) => (
    <span className="min-w-0 flex items-baseline gap-1.5">
      <span className="truncate text-ink-300">{game.you === c ? 'You' : c === 'w' ? game.white : game.black}</span>
      <b className="num text-white shrink-0">{sum.acc[c]?.toFixed(1) ?? '–'}</b>
    </span>
  );
  const first = game.you === 'b' ? 'b' : 'w';
  return (
    <button className="panel px-3.5 py-2.5 flex items-center gap-3 text-sm text-left w-full hover:border-ink-500 transition" onClick={onOpen} aria-label="Back to the game report">
      {side(first)}<span className="text-ink-500">·</span>{side(first === 'w' ? 'b' : 'w')}
      <span className="ml-auto shrink-0 text-xs font-semibold text-ink-300">Report ▸</span>
    </button>
  );
}

function RetryPanel({ retry, setRetry, cls, moves, fens, moverOf, setPly }) {
  const idx = retry.list[retry.i];
  const ref = cls.cls[idx];
  const bestSan = uciToSan(fens[idx], ref.bestUci);
  const last = retry.i >= retry.list.length - 1;
  const nextOne = () => last ? (setRetry(null), setPly(idx + 1)) : setRetry({ ...retry, i: retry.i + 1, status: 'play', tried: null, showBest: false });
  return (
    <div className="panel panel-pad space-y-3 fade-up" key={retry.i}>
      <div className="flex items-center justify-between">
        <span className="h-sec">Retry {retry.i + 1} of {retry.list.length}</span>
        <button className="btn btn-quiet btn-sm" onClick={() => { setRetry(null); setPly(idx + 1); }}>Exit</button>
      </div>
      <div className="text-white font-semibold">Move {fens[idx].split(' ')[5]}: {moverOf(idx) === 'w' ? 'White' : 'Black'} played {moves[idx].san} <span style={{ color: CLASSES[ref.cls].color }}>({CLASSES[ref.cls].label.toLowerCase()})</span>. Find something better.</div>
      {retry.status === 'play' && <p className="text-sm text-ink-300">Make your move on the board.</p>}
      {retry.status === 'checking' && <p className="text-sm text-ink-300 flex items-center gap-2"><Spinner size={14} /> Checking {retry.tried.san}…</p>}
      {retry.status === 'right' && <div className="verdict v-good pop"><div className="font-semibold text-white">{retry.tried.uci === ref.bestUci ? `${retry.tried.san}: the best move.` : `${retry.tried.san} works too.`}</div>{retry.tried.uci !== ref.bestUci && <div className="text-sm text-ink-200">The engine's first choice was {bestSan}.</div>}</div>}
      {retry.status === 'wrong' && <div className="verdict v-bad shake"><div className="font-semibold text-white">{retry.tried.same ? 'That is the game move.' : `${retry.tried.san} isn't it either.`}</div>{retry.tried.wAfter != null && <div className="text-sm text-ink-200">Winning chances {Math.round(retry.tried.wAfter)}% (best keeps {Math.round(ref.wBest)}%).</div>}</div>}
      <div className="grid grid-cols-2 gap-2">
        {(retry.status === 'wrong' || retry.status === 'shown') && <button className="btn" onClick={() => setRetry({ ...retry, status: 'play', tried: null, showBest: false })}>Try again</button>}
        {(retry.status === 'wrong' || retry.status === 'play') && <button className="btn" onClick={() => setRetry({ ...retry, showBest: true, status: 'shown', tried: null })}>Show best</button>}
        {retry.showBest && <div className="col-span-2 text-sm text-emerald-300">Best: {bestSan} · {lineSan(fens[idx], ref.bestLine, 6)}</div>}
        {retry.status !== 'play' && retry.status !== 'checking' && <button className="btn btn-primary col-span-2" onClick={nextOne}>{last ? 'Done' : 'Next mistake'}</button>}
      </div>
    </div>
  );
}
