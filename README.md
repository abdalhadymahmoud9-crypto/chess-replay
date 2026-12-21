# Chess Studio

Review a game, get engine-based move feedback with a full game report, or play (against Stockfish, or a friend on the same device). Runs entirely in the browser; nothing is uploaded unless you sign in to sync notes.

Live: https://abdalhadymahmoud9-crypto.github.io/chess-replay/

## What it does

- **Review** a PGN (paste it, open a file with several games, or a share link) and step through it move by move, with your own notes on every move.
- **Analyze** the whole game with Stockfish 19: every move gets a label, a plain-Arabic explanation built from the engine's numbers, and the game gets a report.
- **Game report**: accuracy per side, average centipawn loss, blunders/mistakes/inaccuracies, and average loss by phase (opening, middlegame, endgame). Click the evaluation graph to jump to any move.
- **Play** a friend on the same device, or the computer at three levels, with optional live evaluation.
- **Share**: copy the PGN or FEN, download the PGN with your notes as comments, or copy a link that reopens the exact game.

## Rules engine

`engine.js` is a self-contained rules engine: castling, en passant, promotion, check, checkmate, stalemate, insufficient material, threefold repetition and the fifty-move rule, plus SAN parsing and PGN import/export.

Move generation is checked against the published perft counts (chessprogramming.org/Perft_Results), which is the standard way to prove an engine generates exactly the legal moves and no others:

| Position | Depth 1 | 2 | 3 | 4 |
| --- | --- | --- | --- | --- |
| Start position | 20 | 400 | 8,902 | 197,281 |
| Kiwipete | 48 | 2,039 | 97,862 | |
| Position 3 (en passant, pins) | 14 | 191 | 2,812 | 43,238 |
| Position 4 (promotions) | 6 | 264 | 9,467 | |
| Position 5 (Talkchess bug position) | 44 | 1,486 | 62,379 | |

## Engine and labels

Stockfish 19 lite (single thread) is downloaded only when you click Analyze or Play, with the exact size shown first (1.87 MB). The two files are fetched from unpkg (npm package `stockfish@19.0.1`), checked for exact size and SHA-256, then run in a Web Worker. See `NOTICE.md`.

Move labels come from the change in engine score at the shown depth (centipawn loss thresholds 10/30/80/200). **Great** means the engine's top move that also punishes a costly previous move (swing of 1.5 pawns or more) or keeps a forced mate. The whole game is searched at depth 12; any position behind a suspected error (loss of 0.80 pawns or more) is re-searched at depth 18 and relabelled, because depth 12 gave a wrong score on one Opera Game position (Stockfish chose a losing reply at depth 12-14 and the correct one from depth 16).

**Brilliant** is our own bounded rule, not Chess.com's: the engine's top move (or within 0.10 pawns of it) that gives up at least 2 pawns of material in a static exchange on its destination square, after which the mover is about equal or better (eval at least -0.50), and was not already clearly winning (below +6.00; a forced-mate sacrifice that is the engine's top move also counts). It is rare by design and can miss quiet or long-term sacrifices. These labels are not Chess.com's algorithm. They are a heuristic, not a human verdict.

**Accuracy** uses the win-probability curve Lichess publishes: the drop in the mover's win probability sets the score for each move, and the game accuracy is the average of those scores. Average centipawn loss is shown next to it because the two disagree in a lost position.

The Arabic explanation per move is built from engine numbers only (score before and after, the engine's preferred move, the opponent's best reply, whether a piece is captured). No language model is used.

## Running it

No build step. Any static server:

```bash
python3 -m http.server 8080     # then open http://localhost:8080
```

Opening `index.html` straight from the disk will not work: the app is ES modules, and browsers block module loading over `file://`.

## Tests

```bash
node --test
```

- `perft.test.js`: perft against the published counts above.
- `engine.test.js`: SAN, castling, en passant, promotion, the Opera Game replay, game-end detection.
- `pgn.test.js`: multi-game files, comments and clock tags, variations, FEN start, export round-trip, movetext wrapping.
- `analysis.test.js`: score-to-label rules, accuracy helpers, the Arabic explanations.
- `merge.test.js`: the three-way merge used by sync, so two devices never silently overwrite each other.

CI runs the suite on every push and pull request (`.github/workflows/test.yml`).

## Files

```
index.html   markup, SEO metadata, PWA manifest link
app.js       the UI: board, navigation, analysis loop, report, play modes
engine.js    rules, SAN/PGN, FEN, game end, perft
analysis.js  scores to labels, accuracy, the Arabic explanations
sf.js        lazy Stockfish loader with size and SHA-256 checks
pieces.js    the original piece set (SVG)
merge.js     three-way merge for synced data
appsync.js   optional Google sign-in sync (Firebase)
```

Optional Google sign-in syncs notes and saved games across devices. There is no online multiplayer.

Licence: GPL-3.0, see `LICENSE` and `NOTICE.md`. Built with AI assistance.


## Coach: your own games, analyzed

The **Coach** tab turns the studio into a coach built from the games you actually play.

- **Your games.** Type a chess.com username; the site pulls the recent games from chess.com's public API. It asks chess.com directly first and falls back to this site's own cached `/api/chess` pass-through, because chess.com's bot filter answers some networks with a challenge page.
- **One game, analyzed.** The same Stockfish search the review tab uses runs in the browser: accuracy for both sides, an evaluation graph, and the three biggest mistakes, each with the position before the move, the move played, the move the engine wanted, and what it cost.
- **Puzzles from your mistakes.** Every mistake becomes a position to solve. The board accepts the engine's move, says so when it is not the best, and shows the solution after two tries.
- **Progress report.** Accuracy and average loss across the games you analyzed, the openings you go wrong in most (sorted by average loss), and your repeating weaknesses: hanging pieces, missed captures and tactics, allowed mates, and opening/middlegame/endgame errors.
- **Nothing is uploaded.** Games come from chess.com, the analysis runs locally, and the results stay in the browser's localStorage.

The whole interface is Arabic (RTL) by default with an English toggle in the header. A service worker caches the app shell, the fonts and the engine file after the first visit, and serves chess.com answers from the cache when the network is down.

## Licence and data
