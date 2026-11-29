// Grok List API: Cloudflare Worker + D1. Auth: X-Key header (or Bearer), checked against SHA-256 hash in env.KEY_HASH.
const STATUSES = ["Inbox", "Doing", "Done", "Archived"];
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,PATCH,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type,X-Key,Authorization",
  "Access-Control-Max-Age": "86400",
};
const json = (o, s = 200) => new Response(JSON.stringify(o, null, 1), { status: s, headers: { "Content-Type": "application/json", ...CORS } });
async function sha256(t) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
async function authed(req, env) {
  let k = req.headers.get("X-Key") || "";
  const a = req.headers.get("Authorization") || "";
  if (!k && a.startsWith("Bearer ")) k = a.slice(7);
  if (!k) return false;
  return (await sha256(k.trim())) === env.KEY_HASH;
}
const clean = (v, n) => (v == null ? "" : String(v)).slice(0, n);
const tagsOf = (v) => (Array.isArray(v) ? v : String(v || "").split(",")).map((t) => t.trim()).filter(Boolean).slice(0, 20).join(",");
const row = (r) => ({ ...r, tags: r.tags ? r.tags.split(",") : [] });

export default {
  async fetch(req, env) {
    const u = new URL(req.url);
    if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
    if (u.pathname === "/" || u.pathname === "/health") return json({ app: "Grok List API", ok: true, docs: "https://orthoalien.github.io/grok-list/" });
    if (!u.pathname.startsWith("/api/")) return json({ error: "not found" }, 404);
    if (!(await authed(req, env))) return json({ error: "unauthorized" }, 401);
    const db = env.DB;
    const now = new Date().toISOString();

    // List: GET /api/items  (or /api/data). Filters: status, tag, since (ISO, by updated_at), q, include_archived=1
    if (req.method === "GET" && (u.pathname === "/api/items" || u.pathname === "/api/data")) {
      const w = [], p = [];
      const st = u.searchParams.get("status");
      if (st) { w.push("status = ?"); p.push(st); }
      else if (u.searchParams.get("include_archived") !== "1") w.push("status != 'Archived'");
      const tag = u.searchParams.get("tag");
      if (tag) { w.push("(',' || tags || ',') LIKE ?"); p.push("%," + tag + ",%"); }
      const since = u.searchParams.get("since");
      if (since) { w.push("updated_at > ?"); p.push(since); }
      const q = u.searchParams.get("q");
      if (q) { w.push("(text LIKE ? OR title LIKE ? OR note LIKE ?)"); p.push("%" + q + "%", "%" + q + "%", "%" + q + "%"); }
      const sql = "SELECT * FROM items" + (w.length ? " WHERE " + w.join(" AND ") : "") + " ORDER BY pos ASC, created_at DESC LIMIT 2000";
      const r = await db.prepare(sql).bind(...p).all();
      return json({ statuses: STATUSES, count: r.results.length, items: r.results.map(row) });
    }
    if (req.method === "GET" && u.pathname.startsWith("/api/items/")) {
      const r = await db.prepare("SELECT * FROM items WHERE id = ?").bind(u.pathname.split("/")[3]).first();
      return r ? json(row(r)) : json({ error: "not found" }, 404);
    }
    // Create: POST /api/items (alias /api/note) {text, title|source, url, device, tags, status, note}
    if (req.method === "POST" && (u.pathname === "/api/items" || u.pathname === "/api/note")) {
      let b; try { b = await req.json(); } catch { return json({ error: "bad json" }, 400); }
      const text = clean(b.text, 20000).trim();
      if (!text) return json({ error: "text required" }, 400);
      const status = STATUSES.includes(b.status) ? b.status : "Inbox";
      const id = crypto.randomUUID();
      const pos = -Date.now(); // newest first
      await db.prepare("INSERT INTO items (id,text,title,url,device,status,tags,note,pos,created_at,updated_at,updated_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind(id, text, clean(b.title || b.source, 500), clean(b.url, 2000), clean(b.device, 100), status, tagsOf(b.tags), clean(b.note, 5000), pos, now, now, clean(b.by || b.device || "api", 100)).run();
      return json({ ok: true, id }, 201);
    }
    // Update: PATCH /api/items/:id {status, tags, note, text, title, pos, by}
    if (req.method === "PATCH" && u.pathname.startsWith("/api/items/")) {
      const id = u.pathname.split("/")[3];
      let b; try { b = await req.json(); } catch { return json({ error: "bad json" }, 400); }
      const set = [], p = [];
      if (b.status !== undefined) { if (!STATUSES.includes(b.status)) return json({ error: "status must be one of " + STATUSES.join(", ") }, 400); set.push("status = ?"); p.push(b.status); }
      if (b.tags !== undefined) { set.push("tags = ?"); p.push(tagsOf(b.tags)); }
      if (b.note !== undefined) { set.push("note = ?"); p.push(clean(b.note, 5000)); }
      if (b.text !== undefined) { set.push("text = ?"); p.push(clean(b.text, 20000)); }
      if (b.title !== undefined) { set.push("title = ?"); p.push(clean(b.title, 500)); }
      if (b.pos !== undefined && isFinite(+b.pos)) { set.push("pos = ?"); p.push(+b.pos); }
      if (!set.length) return json({ error: "nothing to update" }, 400);
      set.push("updated_at = ?", "updated_by = ?"); p.push(now, clean(b.by || "api", 100), id);
      const r = await db.prepare("UPDATE items SET " + set.join(", ") + " WHERE id = ?").bind(...p).run();
      if (!r.meta.changes) return json({ error: "not found" }, 404);
      return json({ ok: true, item: row(await db.prepare("SELECT * FROM items WHERE id = ?").bind(id).first()) });
    }
    return json({ error: "not found" }, 404);
  },
};
