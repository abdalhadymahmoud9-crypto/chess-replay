// Chess rules engine: legal move generation, SAN and PGN, FEN, game-end detection and perft.
// Board: array of 64, index = rank_from_top * 8 + file. Uppercase = white, lowercase = black, "" = empty.
// State: { board, turn: "w" | "b", castle: string of KQkq, ep: square index or -1, half: halfmove clock, full: move number }

export const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

export const sq = (s) => (8 - Number(s[1])) * 8 + (s.charCodeAt(0) - 97);
export const name = (i) => String.fromCharCode(97 + (i % 8)) + (8 - Math.floor(i / 8));
const isWhite = (p) => p !== "" && p === p.toUpperCase();
const colorOf = (p) => (isWhite(p) ? "w" : "b");

const KN = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
const KG = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
const DIAG = [[-1, -1], [-1, 1], [1, -1], [1, 1]], ORTH = [[-1, 0], [1, 0], [0, -1], [0, 1]];

export function attacked(board, target, byColor) {
  const tr = Math.floor(target / 8), tc = target % 8;
  const at = (r, c) => (r < 0 || r > 7 || c < 0 || c > 7 ? null : board[r * 8 + c]);
  const mine = (p, t) => p && colorOf(p) === byColor && p.toUpperCase() === t;
  const pr = byColor === "w" ? 1 : -1; // white pawns attack upward, so they sit one rank below the target
  for (const dc of [-1, 1]) if (mine(at(tr + pr, tc + dc), "P")) return true;
  for (const [dr, dc] of KN) if (mine(at(tr + dr, tc + dc), "N")) return true;
  for (const [dr, dc] of KG) if (mine(at(tr + dr, tc + dc), "K")) return true;
  for (const [dirs, kinds] of [[DIAG, "BQ"], [ORTH, "RQ"]])
    for (const [dr, dc] of dirs) {
      let r = tr + dr, c = tc + dc;
      while (at(r, c) === "") { r += dr; c += dc; }
      const p = at(r, c);
      if (p && colorOf(p) === byColor && kinds.includes(p.toUpperCase())) return true;
    }
  return false;
}

export const inCheck = (st, color = st.turn) => {
  const k = st.board.indexOf(color === "w" ? "K" : "k");
  return k >= 0 && attacked(st.board, k, color === "w" ? "b" : "w");
};

// An en passant square only counts when a pawn of the side to move can actually take on it.
// FIDE repetition rules and FEN both depend on this, so it is normalised everywhere.
function epCapturable(board, turn, ep) {
  if (ep < 0 || ep > 63) return false;
  const pawn = turn === "w" ? "P" : "p", from = ep + (turn === "w" ? 8 : -8);
  const c = ep % 8;
  for (const dc of [-1, 1]) {
    const cc = c + dc;
    if (cc < 0 || cc > 7) continue;
    const i = from - (c - cc); // same rank as `from`, shifted column
    if (i >= 0 && i < 64 && board[i] === pawn) return true;
  }
  return false;
}

export function fromFEN(fen) {
  const parts = String(fen).trim().split(/\s+/);
  const [placement, turn = "w", castle = "-", ep = "-", half = "0", full = "1"] = parts;
  const board = [];
  for (const ch of placement.replace(/\//g, "")) {
    if (/\d/.test(ch)) for (let i = 0; i < Number(ch); i++) board.push("");
    else if ("pnbrqkPNBRQK".includes(ch)) board.push(ch);
    else throw new Error(`Bad FEN: unexpected "${ch}"`);
  }
  if (board.length !== 64) throw new Error("Bad FEN: need 64 squares");
  if (turn !== "w" && turn !== "b") throw new Error("Bad FEN: side to move");
  const epIdx = ep && ep !== "-" && /^[a-h][1-8]$/.test(ep) ? sq(ep) : -1;
  return {
    board, turn,
    castle: castle === "-" ? "" : castle.replace(/[^KQkq]/g, ""),
    ep: epCapturable(board, turn, epIdx) ? epIdx : -1,
    half: Number(half) || 0,
    full: Number(full) || 1,
  };
}

export function toFEN(st) {
  const rows = [];
  for (let r = 0; r < 8; r++) {
    let row = "", empty = 0;
    for (let c = 0; c < 8; c++) {
      const p = st.board[r * 8 + c];
      if (!p) empty++;
      else { if (empty) row += empty; empty = 0; row += p; }
    }
    if (empty) row += empty;
    rows.push(row);
  }
  return `${rows.join("/")} ${st.turn} ${st.castle || "-"} ${st.ep >= 0 ? name(st.ep) : "-"} ${st.half || 0} ${st.full || 1}`;
}

function pseudo(st) {
  const { board, turn, castle, ep } = st, out = [];
  const push = (from, to, extra = {}) => out.push({ from, to, ...extra });
  for (let i = 0; i < 64; i++) {
    const p = board[i];
    if (!p || colorOf(p) !== turn) continue;
    const t = p.toUpperCase(), r = Math.floor(i / 8), c = i % 8;
    if (t === "P") {
      const dir = turn === "w" ? -1 : 1, start = turn === "w" ? 6 : 1, last = turn === "w" ? 0 : 7;
      const add = (to, extra) => {
        if (Math.floor(to / 8) === last) for (const pr of "QRBN") push(i, to, { ...extra, promo: pr });
        else push(i, to, extra);
      };
      const one = i + dir * 8;
      if (board[one] === "") {
        add(one);
        if (r === start && board[one + dir * 8] === "") push(i, one + dir * 8, { double: true });
      }
      for (const dc of [-1, 1]) {
        const cc = c + dc; if (cc < 0 || cc > 7) continue;
        const to = one + dc;
        if (board[to] && colorOf(board[to]) !== turn) add(to, { capture: true });
        else if (to === ep) push(i, to, { capture: true, enPassant: true });
      }
    } else if (t === "N" || t === "K") {
      for (const [dr, dc] of t === "N" ? KN : KG) {
        const rr = r + dr, cc = c + dc;
        if (rr < 0 || rr > 7 || cc < 0 || cc > 7) continue;
        const to = rr * 8 + cc;
        if (!board[to] || colorOf(board[to]) !== turn) push(i, to, { capture: !!board[to] });
      }
      if (t === "K") {
        const home = turn === "w" ? 60 : 4, opp = turn === "w" ? "b" : "w";
        if (i === home && !attacked(board, home, opp)) {
          const ks = turn === "w" ? "K" : "k", qs = turn === "w" ? "Q" : "q", rook = turn === "w" ? "R" : "r";
          if (castle.includes(ks) && board[home + 1] === "" && board[home + 2] === "" && board[home + 3] === rook &&
              !attacked(board, home + 1, opp) && !attacked(board, home + 2, opp)) push(i, home + 2, { castle: "K" });
          if (castle.includes(qs) && board[home - 1] === "" && board[home - 2] === "" && board[home - 3] === "" && board[home - 4] === rook &&
              !attacked(board, home - 1, opp) && !attacked(board, home - 2, opp)) push(i, home - 2, { castle: "Q" });
        }
      }
    } else {
      const dirs = t === "B" ? DIAG : t === "R" ? ORTH : [...DIAG, ...ORTH];
      for (const [dr, dc] of dirs) {
        let rr = r + dr, cc = c + dc;
        while (rr >= 0 && rr < 8 && cc >= 0 && cc < 8) {
          const to = rr * 8 + cc;
          if (!board[to]) push(i, to);
          else { if (colorOf(board[to]) !== turn) push(i, to, { capture: true }); break; }
          rr += dr; cc += dc;
        }
      }
    }
  }
  return out;
}

export function apply(st, m) {
  const board = st.board.slice();
  const p = board[m.from];
  const captured = board[m.to] || m.enPassant;
  board[m.to] = m.promo ? (isWhite(p) ? m.promo : m.promo.toLowerCase()) : p;
  board[m.from] = "";
  if (m.enPassant) board[m.to + (st.turn === "w" ? 8 : -8)] = "";
  if (m.castle === "K") { board[m.to - 1] = board[m.to + 1]; board[m.to + 1] = ""; }
  if (m.castle === "Q") { board[m.to + 1] = board[m.to - 2]; board[m.to - 2] = ""; }
  let castle = st.castle;
  const strip = (chars) => { for (const ch of chars) castle = castle.replace(ch, ""); };
  if (p === "K") strip("KQ");
  if (p === "k") strip("kq");
  for (const [s, ch] of [[63, "K"], [56, "Q"], [7, "k"], [0, "q"]]) if (m.from === s || m.to === s) strip(ch);
  let ep = -1;
  if (m.double) {
    const cand = (m.from + m.to) / 2;
    if (epCapturable(board, st.turn === "w" ? "b" : "w", cand)) ep = cand;
  }
  const half = p.toUpperCase() === "P" || captured ? 0 : (st.half || 0) + 1;
  const full = (st.full || 1) + (st.turn === "b" ? 1 : 0);
  return { board, turn: st.turn === "w" ? "b" : "w", castle, ep, half, full };
}

export function legalMoves(st) {
  return pseudo(st).filter((m) => !inCheck(apply(st, m), st.turn));
}

export function toSAN(st, m, legal = legalMoves(st)) {
  const p = st.board[m.from], t = p.toUpperCase();
  let s;
  if (m.castle) s = m.castle === "K" ? "O-O" : "O-O-O";
  else {
    s = t === "P" ? (m.capture ? name(m.from)[0] : "") : t;
    if (t !== "P") {
      const others = legal.filter((o) => o.from !== m.from && o.to === m.to && st.board[o.from] === p);
      if (others.length) {
        const sameFile = others.some((o) => o.from % 8 === m.from % 8), sameRank = others.some((o) => Math.floor(o.from / 8) === Math.floor(m.from / 8));
        s += !sameFile ? name(m.from)[0] : !sameRank ? name(m.from)[1] : name(m.from);
      }
    }
    if (m.capture) s += "x";
    s += name(m.to);
    if (m.promo) s += "=" + m.promo;
  }
  const next = apply(st, m);
  if (inCheck(next)) s += legalMoves(next).length ? "+" : "#";
  return s;
}

export function parseSAN(st, raw) {
  const san = String(raw).replace(/\s*e\.?p\.?$/i, "").replace(/[+#!?]/g, "").replace(/^0/, "O");
  const legal = legalMoves(st);
  if (/^[O0]-[O0]-[O0]$/.test(san)) return legal.find((m) => m.castle === "Q") || fail(raw);
  if (/^[O0]-[O0]$/.test(san)) return legal.find((m) => m.castle === "K") || fail(raw);
  const mt = san.match(/^([NBRQK])?([a-h])?([1-8])?x?([a-h][1-8])(?:=?([NBRQ]))?$/);
  if (!mt) fail(raw);
  const [, piece = "P", file, rank, dest, promo] = mt, to = sq(dest);
  const found = legal.filter((m) =>
    m.to === to && st.board[m.from].toUpperCase() === piece && (m.promo || undefined) === promo &&
    (!file || name(m.from)[0] === file) && (!rank || name(m.from)[1] === rank));
  if (found.length !== 1) fail(raw);
  return found[0];
}
function fail(san) { throw new Error(`Illegal or unreadable move: ${san}`); }

// Movetext tokenizer: moves, comments ({...}) and the game result, in reading order.
function movetext(body) {
  const out = [];
  const text = String(body)
    .replace(/\$\d+/g, " ")                          // NAGs
    .replace(/\d+\.(\.\.)?/g, " ");                  // move numbers
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "{") { const j = text.indexOf("}", i); out.push({ t: "comment", v: text.slice(i + 1, j < 0 ? text.length : j).trim() }); i = j < 0 ? text.length : j + 1; continue; }
    if (ch === ";") { const j = text.indexOf("\n", i); i = j < 0 ? text.length : j + 1; continue; } // end-of-line comment
    if (ch === "(") { let depth = 0, j = i; for (; j < text.length; j++) { if (text[j] === "(") depth++; else if (text[j] === ")" && --depth === 0) break; } i = j + 1; continue; } // variations dropped
    if (/\s/.test(ch)) { i++; continue; }
    let j = i;
    while (j < text.length && !/[\s{}()]/.test(text[j])) j++;
    const tok = text.slice(i, j);
    i = j;
    if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(tok)) { out.push({ t: "result", v: tok }); continue; }
    if (/^e\.?p\.?$/i.test(tok) || /^\.+$/.test(tok)) continue; // "e.p." marker, stray dots
    out.push({ t: "move", v: tok });
  }
  return out;
}

export function splitPGN(text) {
  const games = [];
  let cur = [];
  const flush = () => { if (cur.length) games.push(cur.join("\n")); cur = []; };
  for (const line of String(text).split(/\r?\n/)) {
    const t = line.trim();
    if (!t) { if (cur.length) cur.push(""); continue; }
    if (/^\[\w+\s+"/.test(t)) {
      if (cur.some((l) => l.trim() && !/^\[/.test(l.trim()))) flush(); // header after movetext = next game
      cur.push(line);
    } else {
      cur.push(line);
    }
  }
  flush();
  return games.filter((g) => g.trim());
}

// Removes [Tag "value"] blocks that sit outside comments, so single-line and multi-line
// header blocks both go, while a {comment} that happens to contain brackets survives.
function stripHeaders(text) {
  const s = String(text);
  let out = "", depth = 0, i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch === "{") { depth++; out += ch; i++; continue; }
    if (ch === "}") { depth = Math.max(0, depth - 1); out += ch; i++; continue; }
    if (depth === 0 && ch === "[") {
      const m = /^\[[A-Za-z]\w*\s+"[^"]*"\]/.exec(s.slice(i));
      if (m) { i += m[0].length; out += " "; continue; }
    }
    out += ch; i++;
  }
  return out;
}

export function parsePGN(text) {
  const headers = {};
  for (const m of String(text).matchAll(/\[([A-Za-z]\w*)\s+"([^"]*)"\]/g)) headers[m[1]] = m[2];
  const tokens = [];
  for (const tk of movetext(stripHeaders(text))) if (tk.t === "move") tokens.push(tk.v);
  return { headers, tokens, result: headers.Result || "*" };
}

// Every game in a PGN file (multi-game files are common: Lichess, Chess.com exports).
export function parsePGNGames(text) {
  return splitPGN(text).map(parsePGN);
}

// Returns positions[0..n] (start plus after each move), the SAN list and the {comments} per ply.
export function replay(pgnText) {
  const { headers, result } = parsePGN(pgnText);
  const body = stripHeaders(pgnText);
  let st = fromFEN(headers.FEN || START_FEN);
  const positions = [{ state: st, move: null }], sans = [], comments = [""];
  for (const tk of movetext(body)) {
    if (tk.t === "comment") { comments[comments.length - 1] = [comments[comments.length - 1], tk.v].filter(Boolean).join(" "); continue; }
    if (tk.t !== "move") continue;
    const m = parseSAN(st, tk.v);
    sans.push(toSAN(st, m));
    st = apply(st, m);
    positions.push({ state: st, move: m });
    comments.push("");
  }
  return { headers, positions, sans, comments, result };
}

// PGN export with the seven-tag roster, optional per-ply notes as comments, and a result tag.
export function toPGN({ headers = {}, sans = [], comments = [], result } = {}) {
  const tag = (k, v) => `[${k} "${String(v).replace(/"/g, "'")}"]`;
  const res = result || headers.Result || "*";
  const head = [
    tag("Event", headers.Event || "Casual game"),
    tag("Site", headers.Site || "Chess Studio"),
    tag("Date", headers.Date || new Date().toISOString().slice(0, 10).replace(/-/g, ".")),
    tag("Round", headers.Round || "-"),
    tag("White", headers.White || "White"),
    tag("Black", headers.Black || "Black"),
    tag("Result", res),
  ];
  if (headers.FEN && headers.FEN !== START_FEN) head.push(tag("SetUp", "1"), tag("FEN", headers.FEN));
  for (const [k, v] of Object.entries(headers)) if (!["Event", "Site", "Date", "Round", "White", "Black", "Result", "FEN", "SetUp"].includes(k)) head.push(tag(k, v));
  const parts = [];
  sans.forEach((s, i) => {
    const n = i / 2 + 1;
    if (i % 2 === 0) parts.push(`${n}.`);
    else if (i === 0) parts.push(`${n}...`);
    parts.push(s);
    const c = comments[i + 1];
    if (c) parts.push(`{${String(c).replace(/[{}]/g, "")}}`);
  });
  parts.push(res);
  // wrap movetext at 80 columns
  const lines = [];
  let line = "";
  for (const p of parts) {
    if ((line + " " + p).trim().length > 80) { lines.push(line.trim()); line = p; } else line += " " + p;
  }
  if (line.trim()) lines.push(line.trim());
  return head.join("\n") + "\n\n" + lines.join("\n") + "\n";
}

// ---- play, FEN export and engine talk ----
export const toUCI = (m) => name(m.from) + name(m.to) + (m.promo ? m.promo.toLowerCase() : "");
export const positionKey = (st) => `${st.board.join("|")} ${st.turn} ${st.castle} ${st.ep}`;

export function insufficientMaterial(board) {
  const pcs = board.filter(Boolean).map((p) => p.toUpperCase()).filter((p) => p !== "K");
  if (!pcs.length) return true;
  if (pcs.length === 1 && (pcs[0] === "B" || pcs[0] === "N")) return true;
  if (pcs.every((p) => p === "B")) { // only bishops, all on one colour
    const squares = board.map((p, i) => [p, i]).filter(([p]) => p && p.toUpperCase() === "B").map(([, i]) => (Math.floor(i / 8) + i) % 2);
    return squares.every((c) => c === squares[0]);
  }
  return false;
}

// positions: array of {state, move}; returns {over, result, reason} for the last position.
export function gameStatus(positions) {
  const st = positions[positions.length - 1].state, legal = legalMoves(st);
  if (!legal.length) return inCheck(st)
    ? { over: true, result: st.turn === "w" ? "0-1" : "1-0", reason: "Checkmate" }
    : { over: true, result: "1/2-1/2", reason: "Stalemate" };
  if (insufficientMaterial(st.board)) return { over: true, result: "1/2-1/2", reason: "Insufficient material" };
  const k = positionKey(st);
  if (positions.filter((p) => positionKey(p.state) === k).length >= 3) return { over: true, result: "1/2-1/2", reason: "Threefold repetition" };
  if ((st.half || 0) >= 100) return { over: true, result: "1/2-1/2", reason: "Fifty-move rule" };
  return { over: false, check: inCheck(st) };
}

// Node count for a position at a fixed depth. The published perft numbers (chessprogramming.org)
// are the standard check that move generation is exactly right, castling and en passant included.
export function perft(st, depth) {
  if (depth <= 0) return 1;
  const moves = legalMoves(st);
  if (depth === 1) return moves.length;
  let n = 0;
  for (const m of moves) n += perft(apply(st, m), depth - 1);
  return n;
}

export function perftDivide(st, depth) {
  const out = {};
  for (const m of legalMoves(st)) out[toSAN(st, m)] = perft(apply(st, m), depth - 1);
  return out;
}
