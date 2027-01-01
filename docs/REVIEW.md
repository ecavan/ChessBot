# How close the review is to chess.com's

Audited in November 2026 against chess.com itself. Data and scripts: `scripts/qa/cc-moves/`.

## What was compared

- **Move labels**: chess.com's Game Review, read move by move, for 13 of Eli's games (788 moves:
  12 blitz at about 290, one daily at 1044 against 709).
- **The report** (accuracy, counts, game rating) for 24 games (48 player-games).
- **Accuracy across ratings**: 110 games from 100 to 2100 with the accuracy chess.com publishes in
  its API (220 player-games).

The app's side was run with the app's own review code on Stockfish 17.1 at a million nodes a
position.

## What chess.com does, as measured

1. **Its evaluations are bigger than Stockfish 17's** once a side is clearly better: +2.7 here is
   about +4.5 there, +4.5 about +8.2, and it tops out near +12.
2. **Labels follow the win chance lost on that scale**, with cuts near 3, 6, 10 and 22 points
   (Excellent, Good, Inaccuracy, Mistake, Blunder). On chess.com's own evaluations those cuts
   reproduce 89% of its labels.
3. **Best is the engine's first choice and nothing else.** A move that scores the same is Excellent.
4. **A Miss is a mistake made right after the opponent's**: 32 of its 36 misses follow a Mistake,
   Blunder or Miss by the other side. (A missed forced mate is also a Miss.)
5. **Great** is nearly always the best move right after the opponent's error (25 of 31).
6. **Its accuracy is not one number.** The review page and its own API disagree about the same
   game by 3.3 points on average, and by up to 12.7 (38 player-games).
7. **Game rating is the player's rating moved by the accuracy.** For ~290-rated blitz players:
   100-150 under 60 accuracy, about the player's rating at 64, +450 at 72, +650 at 85, +770 at 93.
   Daily games are held to a higher standard (about 8 accuracy points), on thinner evidence.

## How the app scores now

| | Before | After |
|---|---|---|
| Same label as chess.com (788 moves) | 53.7% | 64.5% |
| Same band: fine / inaccuracy / mistake-or-worse | 88.9% | 92.9% |
| Accuracy against the review page, mean error (48) | 4.4 | 4.1 |
| Accuracy against the API, mean error (220) | 3.7 (lean +1.4) | 3.4 (lean +0.3) |
| Game rating against chess.com, blitz, mean error (32) | 525 (lean +483) | 116 (no lean) |
| Game rating, daily (16) | | 216 |

The eval-scale table was fitted on the first 8 games and checked on the other 4 before being
refitted on all: same label 54.2% → 60.6% on the held-out games.

## What still differs, and why

- **Best against Excellent** is most of the remaining gap (105 of the 280 moves that differ). The
  two engines often prefer different first moves that are worth the same; that cannot be matched
  without running chess.com's engine at chess.com's depth.
- **Mistake against Blunder / Miss** at the edges: 22 of chess.com's 55 Mistakes get a harsher
  or softer neighbour.
- **Accuracy** is within about 4 points on average and within 5 on 69% of player-games, which is
  where chess.com's own two numbers sit against each other. One game in 24 was off by 19.
- **Counts per player per game**, app minus chess.com: Excellent +2.8, Best −1.0, Mistake −1.1,
  Book −0.5, the rest within ±0.5.
- **Forced** (the only legal move) is its own label on chess.com; the app calls it Best.
- **Game rating for daily games** and for ratings far from 300 rests on few games.

## To re-run

See `scripts/qa/cc-moves/README.md`.

## Depth

The first pass is timed (Settings, 0.4 to 8 s a position; 0.8 s reaches about depth 17 on a desktop).
After it, the review queue goes back over your 40 most recent games and searches every position to
a fixed depth (`reviewDeep`, default 21; each position capped at 20 s). The existing report stays
up until the deeper one is complete; progress is kept in `review.deep`, so it resumes after the app
is closed. It only runs while the app is visible: iOS suspends a web app when it is closed or the
screen locks. The report tag shows the depth reached ("full · depth 21").

## The engine move, on every move

Every move that was not the engine's first choice shows that choice as a blue arrow and in the
move card with its evaluation next to the move played. A second choice within 0.25 of a pawn is
drawn fainter and listed too. The live engine's arrow (Engine button) is violet.

"A chance passed up" (`missedGain` in coach.js) marks an Excellent or Good move of yours where one
of those lines wins at least a piece that the move played does not (2+ pawns of material more,
taking the played line at its best cut-off and the alternative at its worst). These join the key
moments. The label and the accuracy are unchanged: chess.com's bands go by winning chances, and in
a won position passing up a second piece costs almost none.

## Playing through a game

Play (beside the move arrows) steps through the game to the last move; the note, arrows and eval
change as they do by hand. The speed is one saved choice (`autoplaySpeed` in prefs), used for the
engine lines too. The timing lives in `src/lib/autoplay.js`:

- **Fast** 1 s a move, **Normal** 2.5 s. **Slow** is 4.5 s, or longer when the note is longer
  (1.5 s plus 200 words a minute).
- The first move after pressing Play comes after 0.7 s at any speed.
- Play on the last move starts again from the beginning. Space toggles it, except in a text field or
  on a focused button.
- It stops at your inaccuracies, mistakes, blunders and misses (both sides' when neither player is
  you): the note, then the better line plays out at the same speed, then the game carries on. Each
  line plays once per visit to the move. Pausing, stepping or closing the line by hand leaves the
  game paused.
- It pauses when you step or jump, open a line or its details, start Retry, open the delete prompt,
  or leave the page or the app. Closing a line by hand does not set the game moving again.
- The live engine (Engine button) does not search while the game plays, since restarting it on every
  move would make fast playback stutter. It starts on the position you pause on. The eval bar shows
  the review's own numbers meanwhile.
