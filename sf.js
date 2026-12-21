// Lazy loader for Stockfish.js 19.0.1 (lite). Nothing is fetched until load() is called.
// Two builds of the same engine: the multi-threaded one when the page is cross-origin
// isolated (SharedArrayBuffer is available, which needs COOP/COEP headers from the host),
// and the single-threaded one everywhere else. Both come from unpkg (npm package
// "stockfish" 19.0.1), are checked for exact size and SHA-256, then run in a Worker.
const BASE = "https://unpkg.com/stockfish@19.0.1/bin/";
export const FILES = {
  mt: {
    js: { url: BASE + "stockfish-19-lite.js", size: 33426, sha: "dac939ff529668e0168b2f615145ec18b029b753deb6963fd7319d788f964333" },
    wasm: { url: BASE + "stockfish-19-lite.wasm", size: 1697617, sha: "ddf06cdaf0b8e35c11b40530e44db96c2a99c9029c8d621dd9fca97e4872770c" },
  },
  single: {
    js: { url: BASE + "stockfish-19-lite-single.js", size: 28230, sha: "ccb130d7ff29408531c47d859a49f91d59d4f482d05a53eb1a3231a4f624c91a" },
    wasm: { url: BASE + "stockfish-19-lite-single.wasm", size: 1845971, sha: "ee4f115bdb2d32cadf96cada104a05b5ec257d7ad6f57582190b49bc71f096de" },
  },
};
const canThread = () => {
  try { return typeof SharedArrayBuffer !== "undefined" && !!self.crossOriginIsolated; } catch { return false; }
};
// One core per thread, but never more than 4: phones report 8 cores and the little ones
// cost more than they give. The main thread keeps one for the page itself.
export const threads = () => (canThread() ? Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 1)) : 1);
const hashMb = () => (threads() > 1 ? 64 : 32);
const picked = () => (canThread() ? FILES.mt : FILES.single);
const total = () => picked().js.size + picked().wasm.size;
export const sizeShort = () => `${(total() / 1e6).toFixed(1)} MB`;
export const sizeText = () => `${(total() / 1e6).toFixed(2)} MB (${total().toLocaleString("en-US")} bytes)`;
export const multiThreaded = canThread;
const hex = async (buf) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", buf))].map((b) => b.toString(16).padStart(2, "0")).join("");
// One engine instance. The studio uses the shared one; the coach builds a small pool so a
// phone's cores all work on one game (SharedArrayBuffer is not available to us: it needs
// COOP headers that would cut the Google sign-in popup off from the page).
function makeEngine() {
  let worker = null, ready = null, listeners = new Set();
  const send = (cmd) => worker.postMessage(cmd);
  const waitFor = (test) => new Promise((res) => {
    const f = (line) => { const r = test(line); if (r !== undefined) { listeners.delete(f); res(r); } };
    listeners.add(f);
  });
  const api = {
    get isLoaded() { return !!ready; },
    load() {
      if (ready) return ready;
      const set = picked();
      ready = (async () => {
        const got = {};
        for (const [k, f] of Object.entries(set)) {
          const r = await fetch(f.url); if (!r.ok) throw new Error("Download failed (" + r.status + ")");
          const buf = await r.arrayBuffer();
          if (buf.byteLength !== f.size || (await hex(buf)) !== f.sha) throw new Error("Engine file did not match the expected version. Not started.");
          got[k] = buf;
        }
        const wasmUrl = URL.createObjectURL(new Blob([got.wasm], { type: "application/wasm" }));
        const jsUrl = URL.createObjectURL(new Blob([got.js], { type: "text/javascript" }));
        worker = new Worker(jsUrl + "#" + encodeURIComponent(wasmUrl));
        worker.onmessage = (e) => { const line = String(e.data); for (const f of [...listeners]) f(line); };
        const ok = waitFor((l) => (l === "uciok" ? true : undefined)); send("uci"); await ok;
        send("setoption name Hash value " + hashMb());
        const th = threads();
        if (th > 1) send("setoption name Threads value " + th);
        const rd = waitFor((l) => (l === "readyok" ? true : undefined)); send("isready"); await rd;
      })().catch((e) => { ready = null; throw e; });
      return ready;
    },
    terminate() { if (worker) worker.terminate(); worker = null; ready = null; },
  };
  // Search one position. Returns score from the side to move's view: {cp} or {mate}, plus best move, depth, line.
  let busy = Promise.resolve();
  api.search = (fen, { depth = 12, movetime = 0, skill = 20, fresh = true } = {}) => {
    const run = async () => {
      await api.load();
      // fresh=false keeps the transposition table between calls: walking one game move by
      // move reuses what the previous search already proved, which is much faster.
      if (fresh) send("ucinewgame");
      send("setoption name Skill Level value " + skill); send("position fen " + fen);
      let last = {};
      const f = (line) => {
        if (!line.startsWith("info") || !/ score /.test(line) || / (lowerbound|upperbound)/.test(line)) return;
        const m = line.match(/score (cp|mate) (-?\d+)/), d = line.match(/ depth (\d+)/), p = line.match(/ pv (.*)$/);
        if (m) last = { [m[1]]: Number(m[2]), depth: d ? Number(d[1]) : 0, pv: p ? p[1] : "" };
      };
      listeners.add(f);
      const done = waitFor((l) => (l.startsWith("bestmove") ? l.split(" ")[1] : undefined));
      send(movetime ? `go movetime ${movetime}` : `go depth ${depth}`);
      const best = await done; listeners.delete(f);
      return { ...last, best };
    };
    const p = busy.then(run, run); busy = p.catch(() => {}); return p;
  };
  return api;
}

export const createEngine = makeEngine;
const engine = makeEngine();
export const load = engine.load;
export const search = engine.search;
export const isLoaded = () => engine.isLoaded;
export const terminate = engine.terminate;
// How many engine instances to run side by side. Two on a four-core phone, three above
// that; each one is a whole engine in its own Worker, so memory is the limit, not cores.
export const poolSize = () => {
  const hc = navigator.hardwareConcurrency || 2;
  if (canThread()) return 1;
  return Math.max(1, Math.min(hc > 4 ? 3 : 2, hc - 1));
};
