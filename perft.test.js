import { test } from "node:test";
import assert from "node:assert/strict";
import { perft, perftDivide, fromFEN, START_FEN } from "./engine.js";

// Published perft numbers, chessprogramming.org/Perft_Results.
// A move generator that gets every one of these right is handling castling,
// en passant, promotion, pins and check evasion correctly.
const POSITIONS = [
  { name: "start position", fen: START_FEN, counts: [20, 400, 8902, 197281] },
  { name: "Kiwipete", fen: "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1", counts: [48, 2039, 97862] },
  { name: "position 3 (endgame, en passant and pins)", fen: "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1", counts: [14, 191, 2812, 43238] },
  { name: "position 4 (promotions)", fen: "r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1", counts: [6, 264, 9467] },
  { name: "position 5 (talkchess bug position)", fen: "rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8", counts: [44, 1486, 62379] },
];

for (const pos of POSITIONS) {
  test(`perft matches the published counts: ${pos.name}`, () => {
    const st = fromFEN(pos.fen);
    pos.counts.forEach((want, i) => assert.equal(perft(st, i + 1), want, `depth ${i + 1}`));
  });
}

test("perft divide at depth 1 sums to the perft total", () => {
  const st = fromFEN("r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1");
  const div = perftDivide(st, 1);
  assert.equal(Object.values(div).reduce((a, b) => a + b, 0), 48);
  assert.equal(div["O-O"], 1);
  assert.equal(div["O-O-O"], 1);
});

test("perft on a finished game is zero", () => {
  // Fool's mate: no legal moves left for White.
  const st = fromFEN("rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3");
  assert.equal(perft(st, 1), 0);
});
