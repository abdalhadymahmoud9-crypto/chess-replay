import test from "node:test";
import assert from "node:assert/strict";
import { replay, fromFEN } from "./engine.js";
import { motifOf, boardHTML, summarise } from "./coach.js";

const PGN = `[Event "Test"]
[White "A"]
[Black "B"]
[Result "1-0"]

1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0`;

test("motifOf puts the most concrete reason first", () => {
  assert.equal(motifOf({ mate: true, hung: true, missedCapture: true, ply: 40, loss: 900 }), "mate");
  assert.equal(motifOf({ mate: false, hung: true, missedCapture: true, ply: 40, loss: 400 }), "hung");
  assert.equal(motifOf({ mate: false, hung: false, missedCapture: true, ply: 40, loss: 300 }), "missed");
  assert.equal(motifOf({ mate: false, hung: false, missedCapture: false, ply: 10, loss: 300 }), "opening");
  assert.equal(motifOf({ mate: false, hung: false, missedCapture: false, ply: 40, loss: 300 }), "middle");
  assert.equal(motifOf({ mate: false, hung: false, missedCapture: false, ply: 70, loss: 300 }), "end");
});

test("a small loss is never called a hanging piece", () => {
  assert.equal(motifOf({ mate: false, hung: true, missedCapture: false, ply: 40, loss: 60 }), "middle");
});

test("boardHTML draws 64 squares with the pieces of the position", () => {
  const html = boardHTML(fromFEN("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"));
  assert.equal((html.match(/data-sq="/g) || []).length, 64);
  assert.equal((html.match(/class="pc w"/g) || []).length, 16);
  assert.equal((html.match(/class="pc b"/g) || []).length, 16);
});

test("summarise keeps only the analysed side's mistakes, biggest first", () => {
  const rep = replay(PGN);
  const n = rep.positions.length;
  const ev = new Array(n).fill(null).map(() => ({ cp: 0, depth: 12 }));
  ev[6] = { cp: 900, depth: 12 }; // White is winning after Black's 3...Nf6
  const best = new Array(n).fill("");
  const labels = new Array(n).fill(null);
  labels[6] = { key: "blun", loss: 900 };
  const game = { id: "g1", url: "u", opp: "B", oppRating: 1200, myRating: 1200, me: "b", outcome: "loss", opening: "Test", eco: "C20", timeClass: "rapid", date: "2026-12-20", end: 1, rated: true, pgn: PGN };
  const rec = summarise(game, { rep, ev, best, labels });
  assert.equal(rec.top.length, 1);
  assert.equal(rec.top[0].san, "Nf6");
  assert.equal(rec.top[0].loss, 900);
  assert.equal(rec.motifs.opening, 1); // an early move with no material reason lands in the opening bucket
  assert.equal(rec.plies, rep.sans.length);
  assert.equal(rec.graph.length, n);
});
