import { getStore } from "@netlify/blobs";

const DEFAULT_DB = {
  accounts: [
    { username: "kingzz", pass: "6767", bestScore: 9999, role: "dev" },
    { username: "player1", pass: "1234", bestScore: 120, role: "player" }
  ],
  lockState: null,
  telemetry: {}
};

export default async (req) => {
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405 });
  }

  let body = {};
  try {
    body = await req.json();
  } catch (_) {
    return new Response(JSON.stringify({ error: "Invalid JSON" }), { status: 400 });
  }

  const store = getStore("kingzz-arcade-db");
  let db = await store.get("state", { type: "json" });
  if (!db || !Array.isArray(db.accounts)) {
    db = structuredClone(DEFAULT_DB);
    await store.setJSON("state", db);
  }

  const action = body.action;

  if (action === "state") {
    return new Response(JSON.stringify({
      accounts: db.accounts,
      lockState: db.lockState,
      telemetry: db.telemetry || {},
      serverTime: new Date().toISOString()
    }), { headers: { "Content-Type": "application/json" } });
  }

  if (action === "register") {
    const u = String(body.username || "").trim().toLowerCase();
    const p = String(body.password || "").trim();
    if (!u || !p || u === "kingzz") return new Response(JSON.stringify({ error: "Invalid credentials" }), { status: 400 });
    if (!db.accounts.some((a) => a.username === u)) {
      db.accounts.push({ username: u, pass: p, bestScore: 0, role: "player" });
      await store.setJSON("state", db);
    }
    return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } });
  }

  if (action === "login") {
    const u = String(body.username || "").trim().toLowerCase();
    const p = String(body.password || "").trim();
    const user = db.accounts.find((a) => a.username === u && a.pass === p);
    if (!user) return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 });
    return new Response(JSON.stringify({ user }), { headers: { "Content-Type": "application/json" } });
  }

  if (action === "score") {
    const u = String(body.username || "").trim().toLowerCase();
    const s = Number(body.score || 0);
    const acc = db.accounts.find((a) => a.username === u);
    if (acc && Number.isFinite(s) && s > (acc.bestScore || 0)) {
      acc.bestScore = s;
      await store.setJSON("state", db);
    }
    return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } });
  }

  if (action === "lock") {
    const target = String(body.target || "").trim().toLowerCase();
    const customText = String(body.customText || "").trim();
    const pin = String(body.pin || "").trim();
    if (!target || !/^[0-9]+$/.test(pin)) return new Response(JSON.stringify({ error: "Invalid lock payload" }), { status: 400 });
    db.lockState = { active: true, target, customText, pin, lockedAt: new Date().toISOString() };
    await store.setJSON("state", db);
    return new Response(JSON.stringify({ ok: true, lockState: db.lockState }), { headers: { "Content-Type": "application/json" } });
  }

  if (action === "unlock") {
    db.lockState = null;
    await store.setJSON("state", db);
    return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } });
  }

  if (action === "telemetry") {
    const target = String(body.target || "dev").trim().toLowerCase();
    db.telemetry = db.telemetry || {};
    db.telemetry[target] = {
      location: body.location || null,
      updatedAt: new Date().toISOString()
    };
    await store.setJSON("state", db);
    return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } });
  }

  return new Response(JSON.stringify({ error: "Unknown action" }), { status: 400 });
};
