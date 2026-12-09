import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePGN, parsePGNGames, splitPGN, replay, toPGN, toFEN, fromFEN, START_FEN } from "./engine.js";

const GAME_A = `[Event "Test A"]
[White "Alice"]
[Black "Bob"]
[Result "1-0"]

1. e4 {best by test} e5 2. Nf3 Nc6 3. Bb5 a6 1-0`;

const GAME_B = `[Event "Test B"]
[White "Carol"]
[Black "Dave"]
[Result "0-1"]

1. d4 d5 2. c4 e6 0-1`;

test("a file with two games is read as two games", () => {
  const games = parsePGNGames(`${GAME_A}\n\n${GAME_B}`);
  assert.equal(games.length, 2);
  assert.equal(games[0].headers.White, "Alice");
  assert.equal(games[1].headers.White, "Carol");
  assert.equal(games[1].result, "0-1");
  assert.equal(games[1].tokens.length, 4);
});

test("comments are attached to the ply they follow, and clock tags do not become moves", () => {
  const g = replay(`[Event "clocks"]\n\n1. e4 {[%clk 0:02:58]} e5 {[%clk 0:02:55]} 2. Nf3 *`);
  assert.deepEqual(g.sans, ["e4", "e5", "Nf3"]);
  assert.equal(g.comments[1], "[%clk 0:02:58]");
  assert.equal(g.comments[2], "[%clk 0:02:55]");
});

test("variations are dropped without breaking the main line", () => {
  const g = replay("1. e4 e5 (1... c5 2. Nf3 d6) 2. Nf3 Nc6 *");
  assert.deepEqual(g.sans, ["e4", "e5", "Nf3", "Nc6"]);
});

test("a game starting from a FEN header replays from that position", () => {
  const fen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
  const g = replay(`[SetUp "1"]\n[FEN "${fen}"]\n\n1. e4 e5 *`);
  assert.equal(g.positions.length, 3);
  assert.equal(toFEN(g.positions[2].state).split(" ")[0], "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR");
});

test("PGN export round-trips moves, headers, result and notes", () => {
  const src = replay(GAME_A);
  const pgn = toPGN({ headers: src.headers, sans: src.sans, comments: src.comments, result: "1-0" });
  assert.match(pgn, /\[White "Alice"\]/);
  assert.match(pgn, /1\. e4 \{best by test\} e5/);
  const back = replay(pgn);
  assert.deepEqual(back.sans, src.sans);
  assert.equal(back.headers.White, "Alice");
  assert.equal(back.result, "1-0");
  assert.equal(back.comments[1], "best by test");
});

test("exported movetext wraps at 80 columns and keeps the result at the end", () => {
  const long = Array.from({ length: 40 }, (_, i) => (i % 2 ? "Nf3" : "e4"));
  const pgn = toPGN({ sans: long, result: "*" });
  const body = pgn.split("\n\n")[1].trim().split("\n");
  assert.ok(body.length >= 3);
  for (const line of body) assert.ok(line.length <= 80, line);
  assert.ok(body.at(-1).endsWith("*"));
});

test("en passant written with the e.p. suffix is accepted", () => {
  const g = replay("1. e4 a6 2. e5 d5 3. exd6 e.p. *");
  assert.equal(g.sans.at(-1), "exd6");
  assert.equal(g.positions.at(-1).state.board[19], "P"); // d6
});

test("FEN keeps the halfmove clock and move number", () => {
  const st = fromFEN("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1");
  assert.equal(toFEN(st), START_FEN);
  const g = replay("1. Nf3 Nf6 2. Ng1 Ng8");
  assert.equal(toFEN(g.positions.at(-1).state).split(" ").slice(4).join(" "), "4 3");
});

test("splitPGN keeps games apart when headers follow movetext directly", () => {
  const parts = splitPGN(`${GAME_A}${GAME_B.replace(/^\n+/, "")}`);
  assert.equal(parts.length, 2);
});

test("a PGN with no headers still parses", () => {
  const p = parsePGN("1. e4 e5 2. Nf3 *");
  assert.deepEqual(p.tokens, ["e4", "e5", "Nf3"]);
  assert.equal(p.result, "*");
});
