import { replay, name, legalMoves, apply, toSAN, toUCI, toFEN, fromFEN, START_FEN, gameStatus, toPGN } from "./engine.js";
import { OPERA } from "./sample.js";
import { svg } from "./pieces.js";
import { value, moveLoss, label, show, clamp, swingOf, explainAr, explainEn, sacrificeCp, isBrilliant, report } from "./analysis.js";
import * as SF from "./sf.js";
import { t, lang, setLang, toggleLang, applyStatic, onLangChange } from "./i18n.js";
import { initCoach, activate as activateCoach } from "./coach.js";

const $ = (s) => document.querySelector(s);
const NOTES = "chess-replay-notes-v1", GAMES = "chess-games-v1";
const read = (k) => { try { return JSON.parse(localStorage.getItem(k)) || {}; } catch { return {}; } };
let notes = read(NOTES);
let mode = "review", game, ply = 0, key = "", sel = null, flipped = false, pending = null, busy = false;
let evals = null; // { ev, best, labels } for the loaded game, or null
let cancelRequested = false;
const DEPTH = 12, DEEP = 18;
// Time budgets, not depth: the same analysis takes the same wall-clock on a phone as on a laptop.
const FAST_MS = 150, DEEP_MS = 700, DEEP_MAX = 8;
const REASON = { "Checkmate": "reason.checkmate", "Stalemate": "reason.stalemate", "Insufficient material": "reason.material", "Threefold repetition": "reason.repetition", "Fifty-move rule": "reason.fifty" };

const hash = (s) => { let h = 0; for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) | 0; return String(h); };
const fresh = () => ({ headers: {}, positions: [{ state: fromFEN(START_FEN), move: null }], sans: [], comments: [""] });
function setGame(g) { game = g; key = hash(game.sans.join(" ")); ply = 0; sel = null; evals = null; $("#why").textContent = ""; renderReport(); }
function load(text) {
  try {
    setGame(replay(text));
    $("#pgn-err").textContent = "";
    const h = game.headers;
    $("#sub").textContent = h.White && h.Black ? `${h.White} vs ${h.Black}` : t("tagline");
    ply = 0; buildMoves(); render();
    return true;
  } catch (e) {
    $("#pgn-err").textContent = e.message;
    return false;
  }
}
const cur = () => game.positions[ply].state;
function status() {
  const g = gameStatus(game.positions.slice(0, ply + 1)), st = cur();
  if (g.over) {
    const why = t(REASON[g.reason] || "reason.draw");
    return g.result === "1/2-1/2" ? why : why + " · " + t(g.result === "1-0" ? "reason.white" : "reason.black");
  }
  return t("status.turn", { side: t(st.turn === "w" ? "side.w" : "side.b") }) + (g.check ? t("status.check") : "");
}
function buildMoves() {
  $("#moves").innerHTML = game.sans.map((s, i) => {
    const lb = evals && evals.labels[i + 1];
    return `${i % 2 === 0 ? `<span class="n">${i / 2 + 1}.</span>` : ""}<button data-ply="${i + 1}" class="${lb ? "m-" + lb.key : ""}">${s}</button>`;
  }).join("") || `<span class="mute">${t("moves.none")}</span>`;
}
const LIVE_DEPTH = 10;
const live = { on: false, token: 0, cache: new Map() };
// Opt-in live evaluation for Friend/Computer. Stale results are dropped: only the newest request for the position on screen is kept.
function liveEval() {
  if (!live.on || mode === "review" || !SF.isLoaded()) return;
  const st = game.positions[ply].state, fen = toFEN(st);
  if (live.cache.has(fen) || (mode === "cpu" && busy)) return;
  const my = ++live.token;
  if (!legalMoves(st).length) { live.cache.set(fen, gameStatus(game.positions.slice(0, ply + 1)).reason === "Checkmate" ? { mate: 0, depth: 0 } : { cp: 0, depth: 0 }); render(); return; }
  SF.search(fen, { depth: LIVE_DEPTH }).then((r) => {
    live.cache.set(fen, r);
    if (my === live.token && live.on && mode !== "review" && toFEN(game.positions[ply].state) === fen) render();
  }).catch(() => {});
}
// Phones: keep the board and the move controls on screen for the whole game by
// taking the play column out of the flow and telling the page how tall it is.
function pinPlayArea() {
  const col = document.querySelector(".layout > section");
  if (!col) return;
  const on = document.body.classList.contains("playing") && window.innerWidth <= 600;
  if (!on) { document.documentElement.style.removeProperty("--playh"); return; }
  document.documentElement.style.setProperty("--playh", Math.ceil(col.getBoundingClientRect().height) + "px");
}

function render() {
  const { state, move } = game.positions[ply];
  const legal = mode !== "review" && ply === game.sans.length ? legalMoves(state) : [];
  const dests = sel !== null ? legal.filter((m) => m.from === sel).map((m) => m.to) : [];
  let html = "";
  const BADGE = { brill: ["!!", "Brilliant"], great: ["!", "Great"], top: ["\u2605", "Best"], exc: ["\u2713", "Excellent"], good: ["\u2713", "Good"], inacc: ["?!", "Inaccuracy"], mist: ["?", "Mistake"], blun: ["??", "Blunder"], mate: ["#", "Checkmate"] };
  const curLb = evals && ply > 0 && move ? evals.labels[ply] : null, bd = curLb && BADGE[curLb.key];
  for (let k = 0; k < 64; k++) {
    const i = flipped ? 63 - k : k, p = state.board[i], light = (Math.floor(i / 8) + i) % 2 === 0;
    const cls = ["sq", light ? "l" : "d", move && (i === move.from || i === move.to) ? "hl" : "", i === sel ? "sel" : "", dests.includes(i) ? (p ? "cap" : "dot") : ""].join(" ");
    const col = k % 8 === 0 ? `<b class="r">${8 - Math.floor(i / 8)}</b>` : "", fl = k >= 56 ? `<b class="f">${name(i)[0]}</b>` : "";
    html += `<button class="${cls}" data-sq="${i}" aria-label="${name(i)}${p ? " " + p : ""}${bd && move && i === move.to ? ", " + bd[1] + " move" : ""}">${col}${fl}${p ? svg(p) : ""}${bd && move && i === move.to ? `<span class="badge bg-${curLb.key}" aria-hidden="true">${bd[0]}</span>` : ""}</button>`;
  }
  $("#board").innerHTML = html;
  { // evaluation bar: White's share of the bar from the engine score at this position (only after Analyze)
    const bar = $("#evalbar"), e = mode === "review" ? (evals && evals.ev[ply]) : live.cache.get(toFEN(state));
    bar.classList.toggle("off", !e); bar.classList.toggle("flip", flipped);
    if (e) {
      const turn = state.turn, cp = e.mate !== undefined ? (e.mate === 0 ? (turn === "w" ? -1 : 1) * 1500 : (turn === "w" ? 1 : -1) * Math.sign(e.mate) * 1500) : (turn === "w" ? 1 : -1) * Math.max(-1500, Math.min(1500, e.cp));
      $("#evalfill").style.height = (100 / (1 + Math.exp(-cp / 220))).toFixed(1) + "%";
      $("#evaltxt").textContent = e.mate === 0 ? "#" : show(e, turn).replace("White mates in ", "M").replace("Black mates in ", "-M").replace(/^\+/, "");
      bar.dataset.score = show(e, turn); bar.setAttribute("aria-label", t("eval.aria") + ": " + show(e, turn));
    } else { // not analyzed: show a plain material count (pawns), clearly not an engine score
      const V = { p: 1, n: 3, b: 3, r: 5, q: 9 }; let m = 0;
      for (const c of state.board) if (c) m += (c === c.toUpperCase() ? 1 : -1) * (V[c.toLowerCase()] || 0);
      $("#evalfill").style.height = (100 / (1 + Math.exp(-m / 3))).toFixed(1) + "%";
      $("#evaltxt").textContent = m === 0 ? "=" : (m > 0 ? "+" : "") + m;
      bar.dataset.score = ""; bar.setAttribute("aria-label", "Material balance " + (m > 0 ? "+" : "") + m + " (White's view). Analyze the game for the engine score");
    }
    { const em = $("#evalmode"), play = mode !== "review", pend = play && live.on && !e;
      em.className = e ? "eng" : pend ? "wait" : "mat";
      const btn = play ? `<button id="liveToggle" type="button">${live.on ? t("eval.off") : SF.isLoaded() ? t("eval.on") : t("eval.onDownloads", { size: SF.sizeShort() })}</button>` : "";
      em.innerHTML = (e ? `<b>${t("eval.engine")}${play ? t("eval.live", { d: LIVE_DEPTH }) : ""}</b>` : `<b>${t("eval.material")}</b> <span>${play ? t("eval.playNote") : t("eval.materialNote")}</span>`) + btn; }
    bar.title = e ? "Engine evaluation (White's view)" : "Material count only. Press Analyze for the engine score.";
  }
  document.querySelectorAll("#moves button").forEach((b) => b.classList.toggle("cur", Number(b.dataset.ply) === ply));
  { const c = $("#moves .cur"), box = $("#moves");
    if (c && box) {
      // Scroll the move list itself, never the page: on a phone the board sits above
      // this panel, and scrollIntoView on the page pushed it off screen mid-game.
      const cr = c.getBoundingClientRect(), br = box.getBoundingClientRect();
      if (cr.top < br.top || cr.bottom > br.bottom) box.scrollTop += cr.top - br.top - (br.height - cr.height) / 2;
    } }
  $("#counter").textContent = `${ply} / ${game.sans.length}`;
  $("#status").textContent = status();
  liveEval();
  $("#note-label").textContent = ply ? t("notes.for", { n: `${Math.ceil(ply / 2)}${ply % 2 ? "" : "..."} ${game.sans[ply - 1]}` }) : t("notes.start");
  $("#note").disabled = !ply; $("#note").value = ply ? (notes[key] || {})[ply] || "" : "";
  engbox(); why(); drawGraph();
  pinPlayArea();
}
const go = (n) => { ply = Math.max(0, Math.min(game.sans.length, n)); sel = null; render(); announce(); };
function announce() {
  const el = $("#live"); if (!el) return;
  el.textContent = ply ? `${Math.ceil(ply / 2)}${ply % 2 ? "." : "..."} ${game.sans[ply - 1]}. ${status()}` : `${t("notes.start")}. ${status()}`;
}

// ---- engine panel ----
function engbox() {
  const el = $("#engbox"); if (el.dataset.lock) return;
  if (mode === "friend") { el.innerHTML = ""; return; }
  if (mode === "cpu" && !SF.isLoaded()) return; // the download prompt is shown by setMode
  el.innerHTML = `<button id="an" ${busy || game.sans.length < 1 ? "disabled" : ""}>${evals ? t("eng.again") : t("eng.analyze")}${SF.isLoaded() ? "" : t("eng.downloads", { size: SF.sizeShort() })}</button><p class="mute small">${t("eng.note")}</p>`;
}
async function ensure() {
  if (SF.isLoaded()) return true;
  const el = $("#engbox"); el.dataset.lock = "1";
  el.innerHTML = `<p>${t("eng.loading", { size: SF.sizeShort() })}</p>`;
  try { await SF.load(); delete el.dataset.lock; return true; }
  catch (e) { delete el.dataset.lock; el.innerHTML = `<p class="err">${e.message}</p><button id="retry">${t("eng.retry")}</button>`; return false; }
}
function progress(text) {
  const el = $("#engbox");
  el.innerHTML = `<p>${text}</p><button id="cancel" class="ghost">${t("eng.cancel")}</button>`;
}
async function analyze() {
  if (busy) return; busy = true; cancelRequested = false;
  if (!(await ensure())) { busy = false; return; }
  const n = game.positions.length, ev = new Array(n), best = new Array(n);
  const el = $("#engbox"); el.dataset.lock = "1";
  const done = () => { busy = false; delete el.dataset.lock; };
  for (let i = 0; i < n; i++) {
    if (cancelRequested) { done(); engbox(); toast(t("eng.cancelled")); return; }
    progress(t("eng.analyzing", { i: i + 1, n }));
    const st = game.positions[i].state, legal = legalMoves(st);
    if (!legal.length) { ev[i] = gameStatus(game.positions.slice(0, i + 1)).reason === "Checkmate" ? { mate: 0, depth: 0 } : { cp: 0, depth: 0 }; best[i] = null; continue; }
    const r = await SF.search(toFEN(st), { movetime: FAST_MS, fresh: false }); ev[i] = r; best[i] = r.best;
  }
  const mk = () => {
    const labels = [];
    for (let i = 1; i < n; i++) {
      const m = game.positions[i].move, isTop = toUCI(m) === best[i - 1];
      const mated = ev[i].mate === 0;
      const loss = mated ? 0 : moveLoss(ev[i - 1], ev[i]);
      const mateFor = ev[i - 1].mate !== undefined && ev[i - 1].mate > 0;
      const sw = i >= 2 ? swingOf(ev[i - 2], ev[i - 1]) : 0;
      const sac = mated ? 0 : sacrificeCp(game.positions[i - 1].state, m), brill = !mated && isBrilliant({ loss, isTop, sac, evBefore: ev[i - 1], evAfter: ev[i] });
      labels[i] = { ...label(loss, isTop, mated, sw, mateFor, brill), sac, loss, swing: sw };
    }
    return labels;
  };
  let labels = mk();
  // A shallow search can misjudge a position (seen on the Opera Game). Re-search every position behind a suspected error (loss of 0.80+) deeper, then relabel.
  const cand = [];
  labels.forEach((l, i) => { if (l && l.loss >= 80) cand.push({ i, loss: l.loss }); });
  cand.sort((a, b) => b.loss - a.loss);
  const redo = new Set();
  for (const c of cand.slice(0, DEEP_MAX)) { redo.add(c.i - 1); redo.add(c.i); }
  let k = 0;
  for (const j of [...redo].sort((x, y) => x - y)) {
    if (cancelRequested) break;
    progress(t("eng.rechecking", { i: ++k, n: redo.size }));
    const st = game.positions[j].state;
    if (!legalMoves(st).length) continue;
    const r = await SF.search(toFEN(st), { movetime: DEEP_MS, fresh: false }); ev[j] = r; best[j] = r.best;
  }
  if (cancelRequested) { done(); engbox(); toast(t("eng.cancelled")); return; }
  if (redo.size) labels = mk();
  evals = { ev, best, labels };
  done(); buildMoves(); render(); renderReport();
  toast(t("eng.done"));
}
function why() {
  const el = $("#why");
  if (!evals || !ply) { el.innerHTML = evals ? `<p class="mute small">${t("why.pick")}</p>` : ""; return; }
  const lb = evals.labels[ply], prev = game.positions[ply - 1].state, e = evals.ev[ply], bu = evals.best[ply - 1];
  let alt = "";
  if (bu && !lb.key.match(/top|great|brill|mate/)) { const bm = legalMoves(prev).find((m) => toUCI(m) === bu); if (bm) alt = " " + t("why.prefers", { san: `<b><bdi>${toSAN(prev, bm)}</bdi></b>` }); }
  const sc = e.mate === 0 ? t("lbl.mate") : show(e, game.positions[ply].state.turn);
  const st = game.positions[ply].state, mv = game.positions[ply].move;
  const bm = bu && legalMoves(prev).find((m) => toUCI(m) === bu), rb = evals.best[ply], rm = rb && legalMoves(st).find((m) => toUCI(m) === rb);
  const capOf = (state, m) => (m && state.board[m.to] ? state.board[m.to] : "");
  const info = { lb, loss: lb.loss, swing: lb.swing || 0, sacCp: lb.sac || 0, evBefore: evals.ev[ply - 1], evAfter: e, bestSan: bm && !lb.key.match(/top|great|brill|mate/) ? toSAN(prev, bm) : "", replySan: rm && !lb.key.match(/top|great|brill|mate|exc|good/) ? toSAN(st, rm) : "", replyCaptures: capOf(st, rm), moveCaptures: capOf(prev, mv) };
  const ex = `<p class="ar"${lang() === "ar" ? ' dir="rtl" lang="ar"' : ""}>${lang() === "ar" ? explainAr(info) : explainEn(info)}</p>`;
  const tail = lb.key === "top" || lb.key === "great" || lb.key === "brill" || lb.key === "mate" ? "" : " " + t("why.loss", { x: (lb.loss / 100).toFixed(2) });
  el.innerHTML = ex + `<p><span class="tag t-${lb.key}">${t("lbl." + lb.key)}</span> <bdi>${game.sans[ply - 1]}</bdi>. ` + t("why.after", { score: `<b>${sc}</b>`, extra: e.depth ? t("why.depth", { d: e.depth }) : "" }) + alt + tail + `</p>`;
}

// ---- game report: accuracy per side, mistakes, and the evaluation graph ----
function renderReport() {
  const card = $("#reportcard"), box = $("#report");
  if (!card || !box) return;
  if (!evals || game.sans.length < 2) { card.hidden = true; return; }
  const r = report(evals.ev, evals.labels);
  const nm = { w: game.headers.White || "White", b: game.headers.Black || "Black" };
  const row = (k) => {
    const d = r[k], c = d.counts;
    const acc = d.accuracy === null ? "-" : d.accuracy.toFixed(1) + "%";
    return `<div class="rep-side rep-${k}"><div class="rep-head"><span class="rep-dot"></span><strong>${nm[k]}</strong><b>${acc}</b></div>
      <div class="rep-nums"><span>${t("report.avgLoss")} ${d.cpl === null ? "-" : (d.cpl / 100).toFixed(2)}</span><span>${t("report.blunders")} ${c.blun || 0}</span><span>${t("report.mistakes")} ${c.mist || 0}</span><span>${t("report.inacc")} ${c.inacc || 0}</span></div>
      <div class="rep-pills">${["brill", "great", "top", "exc", "good"].map((x) => c[x] ? `<i class="t-${x}">${c[x]} ${t("lbl." + x)}</i>` : "").join("")}</div></div>`;
  };
  const ph = r.phases;
  const phase = (k, t) => (ph[k].n ? `<span><b>${t}</b> ${(ph[k].cpl / 100).toFixed(2)}</span>` : "");
  box.innerHTML = row("w") + row("b") + `<p class="rep-phase">${t("report.phase")}: ${phase("opening", t("phase.opening"))}${phase("middle", t("phase.middle"))}${phase("end", t("phase.end"))}</p>`;
  card.hidden = false;
  drawGraph();
}
function drawGraph() {
  const c = $("#graph"); if (!c) return;
  const on = !!(evals && evals.ev.length > 1);
  c.hidden = !on;
  if (!on) return;
  const dpr = window.devicePixelRatio || 1, w = c.clientWidth || 340, h = 120;
  c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
  const ctx = c.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const n = evals.ev.length - 1, pad = 4;
  const yOf = (cp) => h / 2 - (h / 2 - pad) * (2 / (1 + Math.exp(-cp / 300)) - 1);
  const xOf = (i) => (n ? (i / n) * (w - 2 * pad) + pad : pad);
  const pts = evals.ev.map((e, i) => {
    const cp = e.mate !== undefined ? (e.mate === 0 ? 0 : Math.sign(e.mate) * 1500) : clamp(e.cp);
    const white = (i % 2 === 0 ? 1 : -1) * cp; // ev[i] is from the side to move; odd indexes are Black to move
    return [xOf(i), yOf(white)];
  });
  // area between the curve and the middle line, white on top
  ctx.beginPath(); ctx.moveTo(pts[0][0], h / 2);
  for (const [x, y] of pts) ctx.lineTo(x, y);
  ctx.lineTo(pts.at(-1)[0], h / 2); ctx.closePath();
  ctx.fillStyle = "rgba(241,243,246,.85)"; ctx.fill();
  ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
  for (const [x, y] of pts) ctx.lineTo(x, y);
  ctx.strokeStyle = "rgba(240,176,74,.9)"; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.beginPath(); ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2);
  ctx.strokeStyle = "rgba(147,161,186,.5)"; ctx.lineWidth = 1; ctx.stroke();
  // mark the moves that lost the most
  evals.labels.forEach((lb, i) => {
    if (!lb || !(lb.key === "blun" || lb.key === "mist")) return;
    const [x, y] = pts[i];
    ctx.beginPath(); ctx.arc(x, y, 2.6, 0, Math.PI * 2);
    ctx.fillStyle = lb.key === "blun" ? "#d1403a" : "#e0792f"; ctx.fill();
  });
  // current move
  if (ply > 0) {
    const [x] = pts[ply];
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h);
    ctx.strokeStyle = "rgba(240,176,74,.55)"; ctx.lineWidth = 1; ctx.stroke();
  }
  c.dataset.n = String(n);
}
$("#graph")?.addEventListener("click", (e) => {
  const c = $("#graph"), n = Number(c.dataset.n || 0); if (!n) return;
  const r = c.getBoundingClientRect(), x = e.clientX - r.left;
  go(Math.round(((x - 4) / Math.max(1, r.width - 8)) * n));
});

// ---- play ----
function startPlay() {
  setGame(fresh()); $("#sub").textContent = mode === "cpu" ? "You vs Stockfish" : "Two players, one device"; buildMoves(); render();
  if (mode === "cpu" && human() === "b") cpuMove();
}
const human = () => $("#side").value;
function canMove() { return mode !== "review" && ply === game.sans.length && !gameStatus(game.positions).over && !(mode === "cpu" && cur().turn !== human()) && !busy; }
function play(m) {
  const st = cur(); game.sans.push(toSAN(st, m)); game.positions.push({ state: apply(st, m), move: m }); game.comments.push("");
  evals = null; ply = game.sans.length; sel = null; key = hash(game.sans.join(" ")); buildMoves(); render(); announce();
  if (mode === "cpu" && !gameStatus(game.positions).over && cur().turn !== human()) cpuMove();
}
async function cpuMove() {
  busy = true; $("#status").textContent = t("play.thinking");
  const lv = { easy: { skill: 2, depth: 5 }, mid: { skill: 10, movetime: 400 }, hard: { skill: 20, movetime: 1000 } }[$("#level").value];
  const r = await SF.search(toFEN(cur()), lv); busy = false;
  const m = legalMoves(cur()).find((x) => toUCI(x) === r.best);
  if (m && mode === "cpu") play(m);
}
function tryMove(from, to) {
  const ms = legalMoves(cur()).filter((m) => m.from === from && m.to === to);
  if (ms.length > 1) { pending = ms; sel = from; promo(); return true; }
  if (ms.length === 1) { play(ms[0]); return true; }
  return false;
}
// Click to select, click again to move. Pointer drag does the same thing: the piece stays
// selected while the finger moves and the square under the pointer at release gets the move.
let dragFrom = null, dragAt = 0;
$("#board").addEventListener("pointerdown", (e) => {
  if (!canMove()) return;
  const b = e.target.closest("[data-sq]"); if (!b) return;
  const i = Number(b.dataset.sq), st = cur(), p = st.board[i];
  if (p && (p === p.toUpperCase()) === (st.turn === "w")) { sel = i; dragFrom = i; render(); }
});
document.addEventListener("pointerup", (e) => {
  if (dragFrom === null) return;
  const from = dragFrom; dragFrom = null;
  const el = document.elementFromPoint(e.clientX, e.clientY)?.closest?.("[data-sq]");
  if (!el) { render(); return; }
  const to = Number(el.dataset.sq);
  if (to === from) { render(); return; } // a tap, not a drag: the click handler decides
  dragAt = Date.now();                     // a real drag: ignore the click that follows
  if (!tryMove(from, to)) render();
});
$("#board").addEventListener("click", (e) => {
  if (Date.now() - dragAt < 250) return; // the pointer handlers already dealt with this
  const b = e.target.closest("[data-sq]"); if (!b || !canMove()) return;
  const i = Number(b.dataset.sq), st = cur(), p = st.board[i];
  const mine = p && (p === p.toUpperCase()) === (st.turn === "w");
  if (sel !== null && sel !== i && tryMove(sel, i)) return;
  sel = mine ? i : null; render();
});
function promo() {
  const el = $("#promo"), white = cur().turn === "w"; el.hidden = false;
  el.innerHTML = "<span>Promote to</span>" + ["Q", "R", "B", "N"].map((t) => `<button data-p="${t}" aria-label="${t}">${svg(white ? t : t.toLowerCase())}</button>`).join("");
}
$("#promo").addEventListener("click", (e) => { const b = e.target.closest("[data-p]"); if (!b) return; const m = pending.find((x) => x.promo === b.dataset.p); $("#promo").hidden = true; pending = null; play(m); });

// ---- modes and wiring ----
async function setMode(m) {
  mode = m; busy = false;
  document.querySelectorAll(".tabs button").forEach((b) => b.classList.toggle("on", b.dataset.mode === m));
  const coaching = m === "coach";
  document.body.classList.toggle("coaching", coaching);
  const coachEl = $("#coach"), studioEl = $("#studio"), pgnEl = $("#pgnbox");
  if (coachEl) coachEl.hidden = !coaching;
  if (studioEl) studioEl.hidden = coaching;
  if (pgnEl) pgnEl.hidden = coaching;
  if (coaching) {
    $("#nav").hidden = true; $("#playbar").hidden = true; $("#cpuopts").hidden = true;
    document.body.classList.remove("playing");
    activateCoach();
    return;
  }
  $("#nav").hidden = false; $("#playbar").hidden = m === "review"; $("#cpuopts").hidden = m !== "cpu";
  document.body.classList.toggle("playing", m !== "review");
  pinPlayArea();
  window.scrollTo(0, 0); // a tab switch always starts at the top: on a phone the coach list is long, and keeping the scroll position landed people in the footer of the studio
  const el = $("#engbox"); delete el.dataset.lock;
  if (m === "review") { const pending = window.__loadPgn; window.__loadPgn = null; load(pending || OPERA); return; }
  if (m === "cpu" && !SF.isLoaded()) {
    setGame(fresh()); buildMoves(); render();
    el.innerHTML = `<p>${t("play.needEngine", { size: `<b>${SF.sizeShort()}</b>` })}</p><button id="dl">${t("play.download")}</button>`; return;
  }
  startPlay();
}
document.addEventListener("click", async (e) => {
  const btn = e.target.closest("button"); if (!btn) return;
  if (btn.id === "an") analyze();
  if (btn.id === "cancel") { cancelRequested = true; btn.disabled = true; btn.textContent = t("eng.cancelling"); }
  if (btn.id === "retry") { if (mode === "cpu") { if (await ensure()) startPlay(); } else analyze(); }
  if (btn.id === "dl") { if (await ensure()) { $("#engbox").innerHTML = ""; startPlay(); } }
  if (btn.dataset.mode) setMode(btn.dataset.mode);
});
$("#first").onclick = () => go(0); $("#prev").onclick = () => go(ply - 1);
$("#next").onclick = () => go(ply + 1); $("#last").onclick = () => go(game.sans.length);
$("#moves").onclick = (e) => { if (e.target.dataset.ply) go(Number(e.target.dataset.ply)); };
$("#flip").onclick = () => { flipped = !flipped; render(); };
$("#newgame").onclick = () => { if (mode === "cpu" && !SF.isLoaded()) return; startPlay(); };
$("#side").onchange = () => { flipped = human() === "b"; if (SF.isLoaded()) startPlay(); };
$("#undo").onclick = () => {
  if (busy) return; const n = mode === "cpu" ? 2 : 1;
  for (let k = 0; k < n && game.sans.length; k++) { game.sans.pop(); game.positions.pop(); game.comments.pop(); }
  if (mode === "cpu" && game.sans.length === 0 && human() === "b") { ply = 0; evals = null; buildMoves(); render(); cpuMove(); return; }
  ply = game.sans.length; evals = null; sel = null; buildMoves(); render(); renderReport();
};
document.addEventListener("keydown", (e) => {
  if (/TEXTAREA|SELECT|INPUT/.test(e.target.tagName)) return;
  if (e.key === "ArrowRight") { e.preventDefault(); go(ply + 1); }
  else if (e.key === "ArrowLeft") { e.preventDefault(); go(ply - 1); }
  else if (e.key === "Home") go(0);
  else if (e.key === "End") go(game.sans.length);
  else if (e.key === "f" || e.key === "F") { flipped = !flipped; render(); }
  else if (e.key === "Escape") { $("#promo").hidden = true; pending = null; sel = null; render(); }
});
$("#note").oninput = (e) => {
  notes[key] = notes[key] || {};
  if (e.target.value) notes[key][ply] = e.target.value; else delete notes[key][ply];
  localStorage.setItem(NOTES, JSON.stringify(notes)); $("#saved").textContent = t("notes.saved");
};
function pgnOf() {
  const r = gameStatus(game.positions).result || game.headers.Result || "*";
  const comments = game.sans.map((_, i) => (notes[key] || {})[i + 1] || "");
  return toPGN({ headers: game.headers, sans: game.sans, comments: [""].concat(comments), result: r });
}
function games() {
  const g = read(GAMES), ids = Object.keys(g).filter((id) => g[id] && g[id].title);
  $("#games").innerHTML = ids.length ? `<h2>${t("load.saved")}</h2>` + ids.map((id) => `<div class="g"><button data-gid="${id}" class="ghost">${g[id].title}</button><button data-del="${id}" class="ghost" aria-label="Delete">✕</button></div>`).join("") : "";
}
$("#load").onclick = () => { if ($("#pgn").value.trim()) { setMode("review"); load($("#pgn").value); } };
$("#sample").onclick = () => { $("#pgn").value = ""; setMode("review"); };
$("#save").onclick = () => {
  if (!game.sans.length) return; const g = read(GAMES), id = "g" + hash(game.sans.join(" "));
  g[id] = { title: `${game.headers.White || "White"} vs ${game.headers.Black || "Black"} (${game.sans.length} moves)`, pgn: pgnOf() };
  localStorage.setItem(GAMES, JSON.stringify(g)); games(); toast(t("toast.gameSaved"));
};
$("#games").onclick = (e) => {
  const g = read(GAMES);
  if (e.target.dataset.gid) { setMode("review"); load(g[e.target.dataset.gid].pgn); }
  if (e.target.dataset.del) { delete g[e.target.dataset.del]; localStorage.setItem(GAMES, JSON.stringify(g)); games(); }
};
// ---- copy, download and share ----
function toast(text) {
  const el = $("#toast"); if (!el) return;
  el.textContent = text; el.classList.add("on");
  clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove("on"), 1800);
}
async function copy(text, okText) {
  try {
    if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(text);
    else { const ta = document.createElement("textarea"); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove(); }
    toast(okText);
  } catch { toast(t("toast.copyFail")); }
}
$("#copy-pgn").onclick = () => copy(pgnOf(), t("toast.pgnCopied"));
$("#copy-fen").onclick = () => copy(toFEN(cur()), t("toast.fenCopied"));
$("#download").onclick = () => {
  const blob = new Blob([pgnOf()], { type: "application/x-chess-pgn" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${(game.headers.White || "white").replace(/\s+/g, "-")}-${(game.headers.Black || "black").replace(/\s+/g, "-")}.pgn`;
  a.click(); URL.revokeObjectURL(a.href); toast(t("toast.pgnDownloaded"));
};
$("#share").onclick = () => {
  const b64 = btoa(String.fromCharCode(...new TextEncoder().encode(pgnOf())));
  const url = `${location.origin}${location.pathname}#pgn=${b64}`;
  copy(url, t("toast.shareCopied"));
};
function fromHash() {
  const m = /#pgn=([^&]+)/.exec(location.hash || "");
  if (!m) return false;
  try {
    const bytes = Uint8Array.from(atob(decodeURIComponent(m[1])), (c) => c.charCodeAt(0));
    return load(new TextDecoder().decode(bytes));
  } catch { return false; }
}
$("#evalmode").addEventListener("click", async (e) => {
  if (!e.target.closest("#liveToggle")) return;
  if (live.on) { live.on = false; live.token++; render(); return; }
  const b = e.target.closest("#liveToggle"); b.disabled = true; b.textContent = t("eng.loading", { size: SF.sizeShort() });
  try { await SF.load(); live.on = true; } catch (err) { b.textContent = err.message; return; }
  render();
});
window.addEventListener("hashchange", () => { if (fromHash()) { mode = "review"; document.querySelectorAll(".tabs button").forEach((b) => b.classList.toggle("on", b.dataset.mode === "review")); } });
window.addEventListener("resize", drawGraph);
window.addEventListener("resize", pinPlayArea);
window.addEventListener("orientationchange", pinPlayArea);

window.__chess = { get game() { return game; }, get evals() { return evals; }, get ply() { return ply; }, go, load, setMode, analyze, pgnOf, toFEN, cur, report: () => (evals ? report(evals.ev, evals.labels) : null) };
// ---- language and the coach ----
applyStatic();
document.documentElement.lang = lang();
document.documentElement.dir = lang() === "ar" ? "rtl" : "ltr";
$("#lang").addEventListener("click", () => toggleLang());
onLangChange(() => {
  buildMoves(); render(); renderReport();
  if (mode === "coach") activateCoach();
});
initCoach();
if ("serviceWorker" in navigator && location.protocol === "https:" && !/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}

games();
if (!fromHash()) setMode("review");
