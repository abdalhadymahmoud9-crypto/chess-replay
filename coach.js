// The coach: pull a player's real games from chess.com, run the same Stockfish search the
// studio uses, and turn the numbers into the biggest mistakes, puzzles from those mistakes,
// and a progress report of the openings and weaknesses that keep costing games.
import { replay, legalMoves, apply, toSAN, toUCI, fromFEN, toFEN, name, sq, gameStatus } from "./engine.js";
import { svg } from "./pieces.js";
import { label, moveLoss, swingOf, sacrificeCp, isBrilliant, report as gameReport, value, clamp } from "./analysis.js";
import * as SF from "./sf.js";
import { t, lang, onLangChange } from "./i18n.js";

const LS = {
  user: "chess-coach-user-v1",
  games: "chess-coach-games-v1",
  solved: "chess-coach-solved-v1",
  filter: "chess-coach-filter-v1",
  tab: "chess-coach-tab-v1",
};
const API = "https://api.chess.com/pub";
const DEPTH = 12, DEEP = 18, MAX_GAMES = 24;
const $ = (s, r = document) => r.querySelector(s);
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) || d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

let username = "", player = null, stats = null, games = [], filter = read(LS.filter, "all"), tab = read(LS.tab, "games");
let busy = false, stopFlag = false, current = null, puzzle = null, puzzleState = null;

// ---------- chess.com, cached so a second visit is instant and works offline ----------
const CACHE_TTL = 15 * 60 * 1000;
function cacheGet(key, ttl) {
  try { const r = JSON.parse(localStorage.getItem(key)); if (r && Date.now() - r.at < ttl) return r.v; } catch {}
  return null;
}
function cacheSet(key, v) { try { localStorage.setItem(key, JSON.stringify({ at: Date.now(), v })); } catch {} }
// Direct first: on most connections chess.com answers the browser itself. When it does not
// (its bot filter challenges some networks), fall back to this site's own cached pass-through.
async function ccFetch(url) {
  try {
    const r = await fetch(url, { headers: { Accept: "application/json" } });
    if (r.ok) return await r.json();
    if (r.status === 404) throw new Error(t("coach.err.user"));
  } catch (e) {
    if (e && /coach\.err\.user/.test(e.message)) throw e;
  }
  const path = url.replace("https://api.chess.com/pub/", "");
  const r2 = await fetch("/api/chess?path=" + encodeURIComponent(path), { headers: { Accept: "application/json" } });
  if (r2.status === 404) throw new Error(t("coach.err.user"));
  if (!r2.ok) throw new Error(t("coach.err.net"));
  return await r2.json();
}
async function api(url, ttl = CACHE_TTL) {
  const key = "cc:" + url, hit = cacheGet(key, ttl);
  if (hit) return hit;
  let v;
  try { v = await ccFetch(url); } catch (e) { throw e instanceof Error ? e : new Error(t("coach.err.net")); }
  cacheSet(key, v);
  return v;
}
function headers(pgn) {
  const h = {};
  for (const line of String(pgn).split("\n").slice(0, 40)) {
    const m = /^\[(\w+)\s+"([^"]*)"\]/.exec(line.trim());
    if (m) h[m[1]] = m[2];
  }
  return h;
}
const DRAW = /^(agreed|repetition|stalemate|insufficient|50move|timevsinsufficient|draw)$/;
function openingOf(h) {
  if (h.Opening) return h.Opening;
  if (h.ECOUrl) {
    const slug = h.ECOUrl.split("/openings/")[1] || "";
    return slug.split("-").join(" ").replace(/\s+\d.*$/, "").trim() || h.ECO || "";
  }
  return h.ECO || "";
}
function mapGame(g) {
  const mineW = String(g.white.username).toLowerCase() === username;
  const me = mineW ? "w" : "b";
  const my = mineW ? g.white : g.black, opp = mineW ? g.black : g.white;
  const h = headers(g.pgn);
  const res = String(my.result || "");
  const outcome = res === "win" ? "win" : DRAW.test(res) ? "draw" : "loss";
  return {
    id: g.uuid || g.url, url: g.url, pgn: g.pgn, timeClass: g.time_class || "rapid", rated: !!g.rated,
    end: g.end_time || 0, me, outcome, my: my.username, myRating: my.rating, opp: opp.username, oppRating: opp.rating,
    opening: openingOf(h), eco: h.ECO || "", timeControl: g.time_control || "",
    date: (g.end_time ? new Date(g.end_time * 1000) : new Date()).toISOString().slice(0, 10),
  };
}
async function recentGames(archives) {
  const out = [];
  for (const url of archives.slice(-4).reverse()) {
    const d = await api(url, 5 * 60 * 1000).catch(() => null);
    for (const g of ((d && d.games) || []).slice().reverse()) {
      if (g.rules && g.rules !== "chess") continue;
      if (!g.pgn) continue;
      out.push(mapGame(g));
      if (out.length >= MAX_GAMES) return out;
    }
  }
  return out;
}
function setMsg(text, kind = "") {
  const el = $("#coach-msg");
  if (!el) return;
  el.textContent = text || "";
  el.className = "coach-msg" + (kind ? " " + kind : "");
  el.hidden = !text;
  el.style.display = text ? "" : "none";
}
export async function loadPlayer(raw) {
  const name = String(raw || "").trim().toLowerCase();
  if (!name) return;
  username = name;
  setMsg(t("coach.loading"));
  $("#coach-body").hidden = true;
  try {
    const [p, s, arch] = await Promise.all([
      api(`${API}/player/${username}`),
      api(`${API}/player/${username}/stats`).catch(() => null),
      api(`${API}/player/${username}/games/archives`),
    ]);
    // chess.com answers a renamed account with the account it now belongs to, so take the
    // canonical name from the reply: the games are matched to a side by that name, and a
    // mismatch would put every game on the wrong side of the board.
    const canonical = String((p && p.username) || username).toLowerCase();
    if (canonical !== username) {
      username = canonical;
      try { localStorage.setItem(LS.user, username); } catch {}
      const inp = $("#coach-user"); if (inp) inp.value = username;
    }
    // A closed account still answers the API, with its old games and a status like
    // "closed:fair_play_violations". Say so instead of quietly coaching a dead account.
    const status = String((p && p.status) || "").toLowerCase();
    if (status.startsWith("closed")) {
      player = null;
      throw new Error(t("coach.err.closed"));
    }
    player = p; stats = s;
    games = await recentGames(arch.archives || []);
    if (!games.length) throw new Error(t("coach.err.nogames"));
    try { localStorage.setItem(LS.user, username); } catch {}
    setMsg("");
    $("#coach-body").hidden = false;
    const intro = $(".coach-intro"); if (intro) intro.classList.add("compact");
    const sub = $("#sub"); if (sub) sub.textContent = "@" + username;
    renderProfile(); renderGames(); renderProgress(); renderPuzzles();
  } catch (e) {
    player = null;
    setMsg(e.message || t("coach.err.net"), "err");
  }
}

// ---------- the engine pass ----------
// Two phases on purpose. The scan gives every position a short, fixed time budget, so the
// report (accuracy, graph, biggest mistakes) is on screen in seconds instead of minutes;
// then only the worst three positions are re-searched deeper and the report is rewritten.
// Time, not depth, bounds each search: a slow phone and a fast laptop then finish together.
const FAST_MS = 110, DEEP_MS = 700, DEEP_COUNT = 3;
let pool = null;
// The engines are started once and kept: a second game reuses them instead of downloading
// and verifying the wasm again.
async function engines() {
  const want = Math.min(SF.poolSize(), 3);
  if (pool && pool.length === want && pool.every((e) => e.isLoaded)) return pool;
  pool = Array.from({ length: want }, () => SF.createEngine());
  await Promise.all(pool.map((e) => e.load()));
  return pool;
}
// Contiguous slices, one per engine: each engine walks its own stretch of the game, so its
// transposition table stays warm instead of being reset every other move.
function slice(list, k) {
  const out = Array.from({ length: k }, () => []);
  list.forEach((v, i) => out[Math.floor((i * k) / Math.max(1, list.length))].push(v));
  return out.filter((a) => a.length);
}
async function enginePass(pgn, { onProgress, onPhase } = {}) {
  const rep = replay(pgn);
  const n = rep.positions.length;
  if (n < 2) throw new Error(t("load.err"));
  const ev = new Array(n), best = new Array(n);
  const fastMs = n > 80 ? 90 : 120;
  const todo = [];
  for (let i = 0; i < n; i++) {
    const legal = legalMoves(rep.positions[i].state);
    if (legal.length) { todo.push(i); continue; }
    const mate = gameStatus(rep.positions.slice(0, i + 1)).reason === "Checkmate";
    ev[i] = mate ? { mate: 0, depth: 0 } : { cp: 0, depth: 0 };
    best[i] = null;
  }
  onProgress(t("eng.loading", { size: SF.sizeShort() }), 0.02);
  const workers = await engines();
  let done = 0;
  const chunks = slice(todo, workers.length);
  await Promise.all(chunks.map((chunk, k) => (async () => {
    for (const i of chunk) {
      if (stopFlag) throw new Error("stopped");
      const r = await workers[k].search(toFEN(rep.positions[i].state), { movetime: i < 12 ? Math.round(fastMs / 2) : fastMs, fresh: false });
      ev[i] = r; best[i] = r.best;
      done++;
      onProgress(t("eng.analyzing", { i: done, n: todo.length }), 0.72 * (done / Math.max(1, todo.length)));
    }
  })()));
  const mk = () => {
    const labels = [];
    for (let i = 1; i < n; i++) {
      const m = rep.positions[i].move, isTop = toUCI(m) === best[i - 1];
      const mated = ev[i].mate === 0;
      const loss = mated ? 0 : moveLoss(ev[i - 1], ev[i]);
      const mateFor = ev[i - 1].mate !== undefined && ev[i - 1].mate > 0;
      const sw = i >= 2 ? swingOf(ev[i - 2], ev[i - 1]) : 0;
      const sac = mated ? 0 : sacrificeCp(rep.positions[i - 1].state, m);
      const brill = !mated && isBrilliant({ loss, isTop, sac, evBefore: ev[i - 1], evAfter: ev[i] });
      labels[i] = { ...label(loss, isTop, mated, sw, mateFor, brill), sac, loss, swing: sw };
    }
    return labels;
  };
  let labels = mk();
  if (onPhase) await onPhase({ rep, ev, best, labels, final: false });
  // Deep pass: the three worst positions, and the move before each, get a longer search.
  const cand = [];
  labels.forEach((l, i) => { if (l && l.loss >= 80) cand.push({ i, loss: l.loss }); });
  cand.sort((a, b) => b.loss - a.loss);
  const redo = new Set();
  for (const c of cand.slice(0, DEEP_COUNT)) { redo.add(c.i - 1); redo.add(c.i); }
  const deep = [...redo].filter((j) => legalMoves(rep.positions[j].state).length).sort((x, y) => x - y);
  let k = 0;
  await Promise.all(slice(deep, workers.length).map((chunk, idx) => (async () => {
    for (const j of chunk) {
      if (stopFlag) break;
      onProgress(t("eng.rechecking", { i: ++k, n: deep.length }), 0.72 + 0.28 * (k / Math.max(1, deep.length)));
      const r = await workers[idx].search(toFEN(rep.positions[j].state), { movetime: DEEP_MS, fresh: false });
      ev[j] = r; best[j] = r.best;
    }
  })()));
  if (redo.size) labels = mk();
  return { rep, ev, best, labels };
}

// What kind of mistake was it, using only facts the engine and the rules give us.
export function motifOf({ mate, hung, missedCapture, ply, loss }) {
  if (mate) return "mate";
  if (hung && loss >= 200) return "hung";
  if (missedCapture && loss >= 150) return "missed";
  return ply <= 20 ? "opening" : ply <= 60 ? "middle" : "end";
}
function mistakeAt(rep, ev, best, labels, i) {
  const before = rep.positions[i - 1].state, after = rep.positions[i].state;
  const mv = rep.positions[i].move, lb = labels[i];
  const bestUci = best[i - 1] || "";
  const bm = bestUci ? legalMoves(before).find((m) => toUCI(m) === bestUci) : null;
  const oppBest = best[i];
  const oppMove = oppBest ? legalMoves(after).find((m) => toUCI(m) === oppBest) : null;
  const captured = !!(before.board[mv.to] || mv.enPassant);
  const mate = ev[i].mate !== undefined && ev[i].mate > 0;
  const hung = !!(oppMove && after.board[oppMove.to] && !mate);
  const missedCapture = !!(bm && (before.board[bm.to] || bm.enPassant) && !captured);
  const ply = i;
  return {
    ply, san: rep.sans[i - 1], bestSan: bm ? toSAN(before, bm) : "", bestUci,
    loss: lb.loss, key: lb.key, fen: toFEN(before), lastMove: rep.positions[i - 1].move,
    motif: motifOf({ mate, hung, missedCapture, ply, loss: lb.loss }),
  };
}
export function summarise(game, a) {
  const { rep, ev, labels } = a;
  const r = gameReport(ev, labels);
  const mine = game.me, theirs = mine === "w" ? "b" : "w";
  const all = [];
  for (let i = 1; i < rep.positions.length; i++) {
    const side = i % 2 === 1 ? "w" : "b";
    if (side !== mine) continue;
    const lb = labels[i];
    if (!lb || (lb.key !== "mist" && lb.key !== "blun")) continue;
    all.push(mistakeAt(rep, ev, a.best, labels, i));
  }
  all.sort((x, y) => y.loss - x.loss);
  const motifs = { mate: 0, hung: 0, missed: 0, opening: 0, middle: 0, end: 0 };
  for (const m of all) motifs[m.motif] = (motifs[m.motif] || 0) + 1;
  return {
    id: game.id, url: game.url, user: username, opp: game.opp, oppRating: game.oppRating, myRating: game.myRating,
    me: game.me, outcome: game.outcome, opening: game.opening, eco: game.eco, timeClass: game.timeClass,
    date: game.date, end: game.end, rated: game.rated, pgn: game.pgn,
    accuracy: r[mine].accuracy, oppAccuracy: r[theirs].accuracy, cpl: r[mine].cpl,
    counts: r[mine].counts, phases: r.phases, motifs, mistakes: all.length,
    top: all.slice(0, 3), plies: rep.sans.length,
    graph: ev.map((e, i) => {
      const v = e.mate !== undefined ? (e.mate === 0 ? -1500 : Math.sign(e.mate) * 1500) : clamp(e.cp);
      return (i % 2 === 0 ? 1 : -1) * Math.round(v / 20) * 20;
    }),
    analyzedAt: Date.now(),
  };
}

// ---------- stored analyses ----------
const store = () => read(LS.games, {});
function saveRecord(rec) {
  const all = store();
  all[rec.id] = rec;
  const ids = Object.keys(all);
  if (ids.length > 60) {
    ids.sort((a, b) => (all[a].analyzedAt || 0) - (all[b].analyzedAt || 0));
    ids.slice(0, ids.length - 60).forEach((id) => delete all[id]);
  }
  write(LS.games, all);
}
const recordOf = (id) => store()[id] || null;
const recordsFor = () => Object.values(store()).filter((r) => !username || r.user === username);

function setBar(frac) {
  const bar = $("#coach-bar");
  if (!bar) return;
  bar.hidden = frac == null;
  if (frac != null) bar.firstElementChild.style.width = Math.round(Math.max(2, Math.min(100, frac * 100))) + "%";
}
async function runAnalysis(list) {
  if (busy || !list.length) return;
  busy = true; stopFlag = false;
  const stopBtn = $("#coach-stop"); if (stopBtn) stopBtn.hidden = false;
  let done = 0;
  try {
    for (let k = 0; k < list.length; k++) {
      if (stopFlag) break;
      const game = list[k];
      setMsg(`${t("coach.games.queue", { i: k + 1, n: list.length })} · ${t("coach.games.working", { name: game.opp })}`);
      const a = await enginePass(game.pgn, {
        onProgress: (text, frac) => {
          setMsg(`${t("coach.games.queue", { i: k + 1, n: list.length })} · ${text}`);
          setBar((k + (frac || 0)) / list.length);
        },
        // The scan is enough for a useful report: show it, then let the deep pass sharpen it.
        onPhase: (partial) => {
          saveRecord(summarise(game, partial));
          renderGames(); renderProgress(); renderPuzzles();
          setMsg(`${t("coach.games.queue", { i: k + 1, n: list.length })} · ${t("coach.games.refining")}`);
        },
      });
      saveRecord(summarise(game, a));
      done++;
      renderGames(); renderProgress(); renderPuzzles();
    }
    setMsg(done ? t("coach.games.done", { n: done }) : t("eng.cancelled"), done ? "ok" : "");
  } catch (e) {
    setMsg(e.message === "stopped" ? t("eng.cancelled") : e.message, "err");
  } finally {
    busy = false; stopFlag = false; setBar(null);
    const sb = $("#coach-stop"); if (sb) { sb.hidden = true; sb.disabled = false; }
    renderGames();
  }
}

// ---------- small board used by the mistake cards and the puzzles ----------
export function boardHTML(state, opts = {}) {
  const flipped = !!opts.flipped, sel = opts.sel, dests = opts.dests || [], last = opts.last;
  let html = "";
  for (let k = 0; k < 64; k++) {
    const i = flipped ? 63 - k : k, p = state.board[i], light = (Math.floor(i / 8) + i) % 2 === 0;
    const cls = ["sq", light ? "l" : "d",
      last && (i === last.from || i === last.to) ? "hl" : "",
      i === sel ? "sel" : "", dests.includes(i) ? (p ? "cap" : "dot") : "",
      opts.hint === i ? "hint" : ""].join(" ");
    const col = k % 8 === 0 ? `<b class="r">${8 - Math.floor(i / 8)}</b>` : "";
    const fl = k >= 56 ? `<b class="f">${name(i)[0]}</b>` : "";
    html += `<button type="button" class="${cls}" data-sq="${i}" aria-label="${name(i)}">${col}${fl}${p ? svg(p) : ""}</button>`;
  }
  return html;
}

// ---------- profile and game list ----------
function renderProfile() {
  const box = $("#coach-profile");
  if (!box || !player) return;
  const av = player.avatar ? `<img class="cp-av" src="${esc(player.avatar)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="cp-av"></span>`;
  const chips = [];
  for (const k of ["rapid", "blitz", "daily", "bullet"]) {
    const r = stats && stats["chess_" + k] && stats["chess_" + k].last;
    if (r && r.rating) chips.push(`<span class="cp-chip"><b>${t("coach.stats." + k)}</b><i>${r.rating}</i></span>`);
  }
  box.innerHTML = `${av}<div class="cp-id"><strong>${esc(player.name || player.username)}</strong><span>@${esc(player.username)}</span></div>
    <div class="cp-chips">${chips.join("")}</div>
    <div class="cp-actions"><button class="ghost" id="coach-refresh">${t("coach.refresh")}</button><button class="ghost" id="coach-change">${t("coach.changeUser")}</button></div>`;
}
const FILTERS = ["all", "rapid", "blitz", "daily", "bullet"];
function renderGames() {
  const box = $("#ctab-games");
  if (!box || !player) return;
  const shown = games.filter((g) => filter === "all" || g.timeClass === filter);
  const chips = FILTERS.map((f) => `<button class="chip${f === filter ? " on" : ""}" data-filter="${f}">${t("coach.filter." + f)}</button>`).join("");
  const cards = shown.map((g) => {
    const rec = recordOf(g.id);
    const res = { win: t("coach.games.win"), loss: t("coach.games.loss"), draw: t("coach.games.draw") }[g.outcome];
    const acc = rec && rec.accuracy != null ? `<span class="g-acc">${Math.round(rec.accuracy)}%</span>` : "";
    return `<article class="gcard ${rec ? "done" : ""}" data-id="${esc(g.id)}">
      <div class="g-top">
        <span class="g-res r-${g.outcome}">${res}</span>
        <div class="g-who"><strong>${esc(g.opp)}</strong><span>${g.oppRating || "—"} · ${g.rated ? t("coach.games.rated") : t("coach.games.casual")}</span></div>
        <div class="g-side"><span class="g-cls">${t("coach.filter." + (g.timeClass || "rapid"))}</span><span class="g-date">${esc(g.date)}</span></div>
        ${acc}
      </div>
      <p class="g-open">${esc(g.opening || "")}${g.eco ? ` <bdi class="eco">${esc(g.eco)}</bdi>` : ""}</p>
      <div class="g-actions">
        <button data-act="analyse">${rec ? t("coach.games.analyzed") : t("coach.games.analyze")}</button>
        <button data-act="open" class="ghost">${t("coach.games.open")}</button>
      </div>
      <div class="g-body" ${rec ? "" : "hidden"}></div>
    </article>`;
  }).join("");
  box.innerHTML = `<div class="coach-bar-wrap"><div id="coach-bar" class="coach-bar" hidden><i></i></div></div>
    <div class="coach-head"><h3>${t("coach.games.title")}</h3><div class="coach-bulk"><button id="coach-top3" class="ghost">${t("coach.games.analyzeTop")}</button><button id="coach-stop" class="ghost" hidden>${t("coach.games.stop")}</button></div></div>
    <div class="chips">${chips}</div>
    ${cards || `<p class="mute">${t("coach.games.empty")}</p>`}`;
  // Fill in the analyses we already have.
  shown.forEach((g) => { const rec = recordOf(g.id); if (rec) { const el = box.querySelector(`.gcard[data-id="${CSS.escape(g.id)}"] .g-body`); if (el) el.innerHTML = analysisHTML(rec); } });
  paintGraphs(box);
}

// ---------- one game's analysis, as shown inside its card ----------
function analysisHTML(rec) {
  const acc = rec.accuracy == null ? "—" : Math.round(rec.accuracy) + "%";
  const oacc = rec.oppAccuracy == null ? "—" : Math.round(rec.oppAccuracy) + "%";
  const mistakes = (rec.top || []).map((m) => {
    const st = fromFEN(m.fen);
    return `<div class="mist">
      <div class="mist-board">${boardHTML(st, { last: m.lastMove })}</div>
      <div class="mist-info">
        <span class="tag t-${m.key}">${t("lbl." + m.key)}</span>
        <p class="mist-line">${t("coach.mistake.played")} <bdi class="san">${esc(m.san)}</bdi> · ${t("coach.mistake.best")} <bdi class="san">${esc(m.bestSan)}</bdi></p>
        <p class="mist-loss">${t("coach.mistake.lost", { x: (m.loss / 100).toFixed(1) })}</p>
        <button class="ghost" data-puzzle="${esc(rec.id + ":" + m.ply)}">${t("coach.mistake.puzzle")}</button>
      </div>
    </div>`;
  }).join("");
  return `<div class="an-head">
      <div class="acc"><span>${t("coach.accuracyYours")}</span><div class="acc-bar"><i style="width:${rec.accuracy || 0}%"></i></div><b>${acc}</b></div>
      <div class="acc opp"><span>${t("coach.accuracyOpp")}</span><div class="acc-bar"><i style="width:${rec.oppAccuracy || 0}%"></i></div><b>${oacc}</b></div>
    </div>
    <canvas class="cgraph" data-graph='${JSON.stringify(rec.graph || [])}' aria-label="${t("coach.graph")}" role="img"></canvas>
    <h4 class="mist-title">${t("coach.biggest", { n: (rec.top || []).length || 0 })}</h4>
    ${mistakes || `<p class="mute">${t("coach.noMistakes")}</p>`}`;
}
export function paintGraphs(root) {
  root.querySelectorAll("canvas[data-graph]").forEach((c) => {
    let arr = [];
    try { arr = JSON.parse(c.dataset.graph); } catch { return; }
    const w = c.clientWidth, h = 112;
    if (!w || arr.length < 2) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    const ctx = c.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const pad = 4, n = arr.length - 1;
    const yOf = (cp) => h / 2 - (h / 2 - pad) * (2 / (1 + Math.exp(-cp / 300)) - 1);
    const xOf = (i) => (n ? (i / n) * (w - 2 * pad) + pad : pad);
    ctx.beginPath(); ctx.moveTo(xOf(0), h / 2);
    arr.forEach((cp, i) => ctx.lineTo(xOf(i), yOf(cp)));
    ctx.lineTo(xOf(n), h / 2); ctx.closePath();
    ctx.fillStyle = "rgba(238,242,246,.8)"; ctx.fill();
    ctx.beginPath();
    arr.forEach((cp, i) => (i ? ctx.lineTo(xOf(i), yOf(cp)) : ctx.moveTo(xOf(i), yOf(cp))));
    ctx.strokeStyle = "rgba(232,180,92,.95)"; ctx.lineWidth = 1.6; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2);
    ctx.strokeStyle = "rgba(147,163,181,.45)"; ctx.lineWidth = 1; ctx.stroke();
  });
}

// ---------- the report ----------
const WEAK_TIP = { mate: "mateTip", hung: "hungTip", missed: "missedTip", opening: "openingTip", middle: "middleTip", end: "endTip" };
function renderProgress() {
  const box = $("#ctab-progress");
  if (!box) return;
  const recs = recordsFor().sort((a, b) => (a.end || 0) - (b.end || 0));
  const head = `<div class="coach-head"><h3>${t("coach.progress.title")}</h3></div>`;
  if (!recs.length) { box.innerHTML = head + `<p class="mute">${t("coach.progress.empty")}</p>`; return; }
  const avg = (f) => { const v = recs.map(f).filter((x) => x != null && !isNaN(x)); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const acc = avg((r) => r.accuracy), cpl = avg((r) => r.cpl);
  const blunders = recs.reduce((s, r) => s + ((r.counts && r.counts.blun) || 0), 0);
  const byOpen = new Map();
  for (const r of recs) {
    const key = r.opening || t("coach.progress.noOpening");
    const e = byOpen.get(key) || { name: key, n: 0, cpl: 0, acc: 0, blun: 0 };
    e.n++; e.cpl += r.cpl || 0; e.acc += r.accuracy || 0; e.blun += (r.counts && r.counts.blun) || 0;
    byOpen.set(key, e);
  }
  const openings = [...byOpen.values()].map((e) => ({ ...e, cpl: e.cpl / e.n, acc: e.acc / e.n })).sort((a, b) => b.cpl - a.cpl).slice(0, 6);
  const motifs = { mate: 0, hung: 0, missed: 0, opening: 0, middle: 0, end: 0 };
  recs.forEach((r) => Object.keys(motifs).forEach((k) => { motifs[k] += (r.motifs && r.motifs[k]) || 0; }));
  const weak = Object.entries(motifs).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 4);
  const recent = recs.slice(-6);
  const kpi = (label, val, unit) => `<div class="kpi"><span>${label}</span><b>${val}${unit || ""}</b></div>`;
  box.innerHTML = `${head}
    <div class="kpis">
      ${kpi(t("coach.progress.games"), recs.length)}
      ${kpi(t("coach.progress.avgAcc"), acc == null ? "—" : Math.round(acc), "%")}
      ${kpi(t("coach.progress.avgCpl"), cpl == null ? "—" : (cpl / 100).toFixed(2))}
      ${kpi(t("coach.progress.blunders"), blunders)}
    </div>
    ${recs.length < 3 ? `<p class="mute small">${t("coach.progress.needMore")}</p>` : ""}
    <section class="rep-block">
      <h4>${t("coach.progress.weak")}</h4>
      <ul class="weak">${weak.map(([k, v]) => `<li><span class="weak-n">${v}</span><div><strong>${t("coach.weak." + k)}</strong><p>${t("coach.weak." + WEAK_TIP[k])}</p></div></li>`).join("") || `<li class="mute">—</li>`}</ul>
    </section>
    <section class="rep-block">
      <h4>${t("coach.progress.openings")}</h4>
      <p class="mute small">${t("coach.progress.openingsHint")}</p>
      <div class="table">
        <div class="tr th"><span>${t("coach.progress.opening")}</span><span>${t("coach.progress.games")}</span><span>${t("coach.progress.avgCpl")}</span><span>${t("coach.progress.avgAcc")}</span></div>
        ${openings.map((o) => `<div class="tr"><span class="op">${esc(o.name)}</span><span>${o.n}</span><span>${(o.cpl / 100).toFixed(2)}</span><span>${Math.round(o.acc)}%</span></div>`).join("")}
      </div>
    </section>
    <section class="rep-block">
      <h4>${t("coach.progress.recent")}</h4>
      <div class="recent">${recent.map((r) => `<div class="rc"><b>${Math.round(r.accuracy || 0)}%</b><span>${esc(r.opp)}</span></div>`).join("")}</div>
    </section>`;
}

// ---------- puzzles ----------
export function allPuzzles() {
  const out = [];
  for (const rec of recordsFor()) {
    for (const m of rec.top || []) {
      if (m.fen && m.bestUci) out.push({ id: rec.id + ":" + m.ply, fen: m.fen, solution: m.bestUci, san: m.bestSan, opp: rec.opp, loss: m.loss, key: m.key });
    }
  }
  return out.sort((a, b) => b.loss - a.loss);
}
function setPuzzle(p) {
  puzzle = p;
  puzzleState = { pos: fromFEN(p.fen), sel: null, dests: [], solved: false, tries: 0, hint: null, msg: "" };
  renderPuzzles();
}
function renderPuzzles() {
  const box = $("#ctab-puzzles");
  if (!box) return;
  const list = allPuzzles(), solved = read(LS.solved, {});
  const done = list.filter((p) => solved[p.id]).length;
  const head = `<div class="coach-head"><h3>${t("coach.puzzles.title")}</h3><span class="mute small">${t("coach.puzzles.count", { n: list.length })} · ${t("coach.puzzles.solved", { n: done })}</span></div>`;
  if (!list.length) { box.innerHTML = head + `<p class="mute">${t("coach.puzzles.empty")}</p>`; return; }
  if (!puzzle || !list.some((p) => p.id === puzzle.id)) { setPuzzle(list.find((p) => !solved[p.id]) || list[0]); return; }
  const st = puzzleState;
  const msg = st.solved
    ? `<p class="pz-ok">${t("coach.puzzles.correct")} <bdi class="san">${esc(puzzle.san)}</bdi></p>`
    : st.msg ? `<p class="pz-no">${st.msg}</p>` : `<p class="pz-prompt">${t("coach.puzzles.yourTurn")}</p>`;
  box.innerHTML = head + `<div class="pz">
      <div class="pz-board" id="pz-board">${boardHTML(st.pos, { sel: st.sel, dests: st.dests, hint: st.hint, flipped: st.pos.turn === "b" })}</div>
      <div class="pz-side">
        ${msg}
        ${st.hint != null && !st.solved ? `<p class="mute small">${t("coach.puzzles.hint")}</p>` : ""}
        <p class="mute small">${t("coach.puzzles.from", { opp: esc(puzzle.opp) })}</p>
        <div class="pz-actions">${st.solved ? `<button data-pz="next">${t("coach.puzzles.next")}</button>` : `<button class="ghost" data-pz="show">${t("coach.puzzles.show")}</button>`}</div>
        <div class="pz-list">${list.map((p, i) => `<button class="pz-dot${p.id === puzzle.id ? " on" : ""}${solved[p.id] ? " done" : ""}" data-pz-id="${esc(p.id)}" aria-label="${i + 1}">${i + 1}</button>`).join("")}</div>
      </div>
    </div>`;
}
function onPzSquare(i) {
  const st = puzzleState;
  if (!st || st.solved || !puzzle) return;
  const legal = legalMoves(st.pos);
  if (st.sel !== null) {
    const moves = legal.filter((m) => m.from === st.sel && m.to === i);
    if (moves.length) {
      if (toUCI(moves[0]) === puzzle.solution) {
        st.pos = apply(st.pos, moves[0]);
        st.solved = true; st.sel = null; st.dests = []; st.msg = "";
        const s = read(LS.solved, {});
        s[puzzle.id] = true; write(LS.solved, s);
        renderPuzzles();
        return;
      }
      st.tries++; st.sel = null; st.dests = [];
      st.msg = t("coach.puzzles.wrong");
      if (st.tries >= 2) st.hint = sq(puzzle.solution.slice(0, 2));
      renderPuzzles();
      return;
    }
  }
  const p = st.pos.board[i];
  if (p && (p === p.toUpperCase()) === (st.pos.turn === "w")) {
    st.sel = i; st.dests = legal.filter((m) => m.from === i).map((m) => m.to); st.msg = "";
  } else { st.sel = null; st.dests = []; }
  renderPuzzles();
}
function nextPuzzle() {
  const list = allPuzzles(), solved = read(LS.solved, {});
  if (!list.length) return;
  const at = list.findIndex((p) => puzzle && p.id === puzzle.id);
  const order = list.slice(at + 1).concat(list.slice(0, Math.max(0, at + 1)));
  setPuzzle(order.find((p) => !solved[p.id]) || order[0] || list[0]);
}

// ---------- wiring ----------
export function setTab(next) {
  tab = next === "progress" || next === "puzzles" ? next : "games";
  write(LS.tab, tab);
  document.querySelectorAll("[data-ctab]").forEach((b) => b.classList.toggle("on", b.dataset.ctab === tab));
  for (const k of ["games", "progress", "puzzles"]) { const el = $("#ctab-" + k); if (el) el.hidden = k !== tab; }
  if (tab === "games") { renderGames(); }
  if (tab === "progress") renderProgress();
  if (tab === "puzzles") renderPuzzles();
}
export function activate() {
  const saved = (() => { try { return localStorage.getItem(LS.user) || ""; } catch { return ""; } })();
  if (saved && !player) { const inp = $("#coach-user"); if (inp) inp.value = saved; loadPlayer(saved); }
  setTab(tab);
}
export function initCoach() {
  const root = $("#coach");
  if (!root) return;
  const form = $("#coach-form");
  if (form) form.addEventListener("submit", (e) => { e.preventDefault(); loadPlayer($("#coach-user").value); });
  root.addEventListener("click", (e) => {
    const t0 = e.target.closest("button, [data-ctab]");
    if (!t0) return;
    if (t0.dataset.ctab) { setTab(t0.dataset.ctab); return; }
    if (t0.id === "coach-change") {
      $("#coach-body").hidden = true; setMsg("");
      const intro = $(".coach-intro"); if (intro) intro.classList.remove("compact");
      $("#coach-user").focus(); $("#coach-user").select(); return;
    }
    if (t0.id === "coach-refresh") {
      try {
        Object.keys(localStorage).filter((k) => k.startsWith("cc:") && k.toLowerCase().includes(username)).forEach((k) => localStorage.removeItem(k));
      } catch {}
      loadPlayer(username);
      return;
    }
    if (t0.id === "coach-stop") { stopFlag = true; t0.disabled = true; return; }
    if (t0.id === "coach-top3") {
      const todo = games.filter((g) => !recordOf(g.id)).slice(0, 3);
      if (todo.length) runAnalysis(todo);
      return;
    }
    if (t0.dataset.filter) { filter = t0.dataset.filter; write(LS.filter, filter); renderGames(); return; }
    const card = t0.closest(".gcard");
    if (card && t0.dataset.act) {
      const game = games.find((g) => g.id === card.dataset.id);
      if (!game) return;
      if (t0.dataset.act === "open") {
        window.__loadPgn = game.pgn;
        if (window.__chess) window.__chess.setMode("review");
        return;
      }
      const rec = recordOf(game.id);
      const body = card.querySelector(".g-body");
      if (rec) { body.hidden = !body.hidden; if (!body.hidden) { body.innerHTML = analysisHTML(rec); paintGraphs(body); } return; }
      runAnalysis([game]);
      return;
    }
    if (t0.dataset.puzzle) {
      const p = allPuzzles().find((x) => x.id === t0.dataset.puzzle);
      if (p) { setTab("puzzles"); setPuzzle(p); }
      return;
    }
    if (t0.dataset.pzId) { const p = allPuzzles().find((x) => x.id === t0.dataset.pzId); if (p) setPuzzle(p); return; }
    if (t0.dataset.pz === "next") { nextPuzzle(); return; }
    if (t0.dataset.pz === "show") {
      if (puzzleState) { puzzleState.solved = true; puzzleState.msg = t("coach.puzzles.solution", { san: puzzle.san }); renderPuzzles(); }
      return;
    }
    const sqBtn = e.target.closest("#pz-board [data-sq]");
    if (sqBtn) { onPzSquare(Number(sqBtn.dataset.sq)); return; }
  });
  onLangChange(() => {
    if (!player) return;
    renderProfile(); renderGames(); renderProgress(); renderPuzzles(); setTab(tab);
  });
  window.addEventListener("resize", () => { paintGraphs($("#ctab-games")); });
}
