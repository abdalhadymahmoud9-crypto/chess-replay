// A thin, cached pass-through to chess.com's public API.
// Why it exists: chess.com sits behind a bot filter that answers a plain browser request
// with a challenge page, so a static site cannot always read the API directly. This function
// asks with a descriptive User-Agent the way chess.com asks clients to, and caches the answer
// at the edge so repeat visits cost one request. Only public player and games paths are allowed.
const ALLOWED = /^(player\/[A-Za-z0-9_-]+(\/stats|\/games\/archives|\/games\/\d{4}\/\d{2})?)$/;
const UA = "ChessStudio/2.2 (chess coach; +https://abdalhady-chess-studio.vercel.app)";

export default async function handler(req, res) {
  const path = String((req.query && req.query.path) || "").replace(/^\/+/, "");
  if (!ALLOWED.test(path)) {
    res.status(400).json({ error: "bad path" });
    return;
  }
  try {
    const r = await fetch("https://api.chess.com/pub/" + path, {
      headers: { "User-Agent": UA, Accept: "application/json" },
    });
    if (!r.ok) {
      res.status(r.status === 404 ? 404 : 502).json({ error: "upstream " + r.status });
      return;
    }
    const body = await r.text();
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Cache-Control", "public, s-maxage=600, stale-while-revalidate=86400");
    res.status(200).send(body);
  } catch (e) {
    res.status(502).json({ error: "upstream unreachable" });
  }
}
