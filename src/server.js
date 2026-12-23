import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PROVIDERS, activeProvider, ask, keyFor, listModels } from "./ai.js";
import { calendarFile } from "./calendar.js";
import { InputError, httpsUrl, list, text } from "./clean.js";
import { isDate, today } from "./dates.js";
import { getJob } from "./jobs.js";
import { APP_STATUSES, applyOp } from "./ops.js";
import { openNews, readFeed, readingLevel, studyWords } from "./news.js";
import { openStore } from "./store.js";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).version;
const STATIC = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/style.css": ["style.css", "text/css; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/icon.svg": ["icon.svg", "image/svg+xml"],
  "/icon.png": ["icon.png", "image/png"],
  "/manifest.webmanifest": ["manifest.webmanifest", "application/manifest+json"],
};
const HEADERS = {
  "content-security-policy": "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
};
const MAX_BODY = 12_000_000;
const MAX_WRONG_CODES = 5;

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");

/** The address other devices on the same Wi-Fi can reach. Virtual adapters are skipped. */
export function lanAddress(nets = os.networkInterfaces()) {
  const found = [];
  for (const [name, list] of Object.entries(nets)) {
    if (/docker|veth|vethernet|virtual|vmware|vbox|wsl|br-|tun|tap|tailscale|zt/i.test(name)) continue;
    for (const n of list) if (n.family === "IPv4" && !n.internal && /^(192\.168|10|172\.(1[6-9]|2\d|3[01]))\./.test(n.address)) found.push(n.address);
  }
  return found.sort((a, b) => b.startsWith("192.168") - a.startsWith("192.168"))[0] || "";
}

async function readJson(req) {
  if (!/^application\/json\b/.test(req.headers["content-type"] || "")) throw new HttpError(415, "Send JSON.");
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) throw new HttpError(413, "That is too large.");
    chunks.push(c);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (body && typeof body === "object") return body;
  } catch { /* answered below */ }
  throw new HttpError(400, "That request is not valid.");
}

export async function startApp({ port = 4321, store = openStore(), lanHost = lanAddress() } = {}) {
  const jobs = new Map();
  const news = openNews(store.dir, VERSION);
  let lan = null;
  let code = "";
  let wrong = 0;
  let blockedUntil = 0;
  const newCode = () => { code = String(crypto.randomInt(0, 1e6)).padStart(6, "0"); wrong = 0; };

  const phoneInfo = () => ({ on: Boolean(lan), url: lan ? `http://${lanHost}:${lan.address().port}` : "", code: lan ? code : "", available: Boolean(lanHost) });

  function overview(local) {
    const settings = store.settings();
    const provider = activeProvider(settings);
    return {
      state: store.state(),
      meta: {
        local, provider,
        providerName: provider ? PROVIDERS[provider].name : "",
        running: [...jobs.values()].filter((j) => j.status === "running").map(({ id, name, args }) => ({ id, name, args })),
        appStatuses: APP_STATUSES,
        ...(local ? {
          providers: Object.entries(PROVIDERS).map(([id, p]) => ({ id, name: p.name, keysPage: p.keysPage, model: settings.models[id] || p.model, hasKey: Boolean(keyFor(settings, id)), fromEnv: !settings.keys[id] && Boolean(process.env[p.env]) })),
          phone: phoneInfo(),
          command: [process.execPath, path.join(ROOT, "bin", "switchback.js"), "mcp"],
          dataDir: store.dir,
          version: VERSION,
          feeds: settings.feeds || [],
        } : {}),
      },
    };
  }

  // An AI answer can take minutes. It runs here in the background, so locking the
  // phone or closing the tab does not lose it.
  function startJob(name, args, now) {
    const job = getJob(name);
    const same = JSON.stringify([name, args.id || ""]);
    for (const j of jobs.values()) if (j.status === "running" && j.same === same) throw new InputError("That is already being written.");
    const prompt = job.brief(store.state(), args, now);
    const settings = store.settings();
    if (!activeProvider(settings)) throw new InputError("Connect your Claude or ChatGPT account in Settings first.");
    const entry = { id: crypto.randomUUID(), name, args: { id: args.id, date: args.date }, same, status: "running", error: "" };
    jobs.set(entry.id, entry);
    ask(settings, prompt)
      .then((reply) => { store.update((state) => job.save(state, args, reply, now)); entry.status = "done"; })
      .catch((error) => {
        if (!(error instanceof InputError)) console.error(error);
        entry.status = "failed";
        entry.error = error instanceof InputError ? error.message : "Something went wrong. Try again.";
      })
      .finally(() => setTimeout(() => jobs.delete(entry.id), 10 * 60_000).unref());
    return entry.id;
  }

  const LOCAL_ONLY = {
    async "/api/settings"(body) {
      const { provider } = body;
      if (provider !== "" && !Object.hasOwn(PROVIDERS, provider)) throw new InputError("Unknown account type.");
      const key = text(body.key, 400);
      let models = [];
      if (provider) {
        const useKey = key || keyFor(store.settings(), provider);
        if (!useKey) throw new InputError("Paste your API key first.");
        if (/\s/.test(useKey) || /[^\x21-\x7e]/.test(useKey)) throw new InputError("That does not look like an API key. Copy it again without spaces.");
        models = await listModels(provider, useKey);
      }
      store.updateSettings((s) => {
        s.provider = provider;
        if (key) s.keys[provider] = key;
        if (provider && text(body.model, 100)) s.models[provider] = text(body.model, 100);
      });
      return { models };
    },
    "/api/forget-key"({ provider }) {
      if (!Object.hasOwn(PROVIDERS, provider)) throw new InputError("Unknown account type.");
      store.updateSettings((s) => { delete s.keys[provider]; if (s.provider === provider) s.provider = ""; });
      return {};
    },
    async "/api/feeds"({ feeds }) {
      const clean = [...new Set(list(feeds, 8).map(httpsUrl))];
      if (clean.includes("")) throw new InputError("Start the link with https://");
      const known = store.settings().feeds || [];
      for (const url of clean.filter((u) => !known.includes(u))) {
        const items = await readFeed({ url }).catch(() => []);
        if (!items.length) throw new InputError("No articles were found at that link. Look for the site's RSS link.");
      }
      store.updateSettings((s) => { s.feeds = clean; });
      return {};
    },
    async "/api/phone"({ on }) {
      await setPhone(Boolean(on));
      store.updateSettings((s) => { s.phone = Boolean(on); if (!on) s.sessions = []; });
      return {};
    },
  };

  const SHARED = {
    "/api/op": ({ op, args, now }) => { applyOp(store, op, args, now); return {}; },
    "/api/ai": ({ job, args, now }) => ({ id: startJob(job, args || {}, now) }),
    "/api/brief": ({ job, args, now }) => ({ prompt: getJob(job).brief(store.state(), args || {}, now) }),
    "/api/reply": ({ job, args, reply, now }) => {
      const j = getJob(job);
      store.update((state) => j.save(state, args || {}, reply, now));
      return {};
    },
  };

  const paired = (req) => {
    const token = /(?:^|;\s*)switchback=([a-f0-9]{64})/.exec(req.headers.cookie || "")?.[1];
    return Boolean(token) && store.settings().sessions.includes(sha(token));
  };

  function pair({ code: given }, res) {
    if (Date.now() < blockedUntil) throw new HttpError(429, "Too many wrong codes. Wait a minute, then use the new code on your computer.");
    if (String(given || "").replace(/\s/g, "") !== code) {
      if (++wrong >= MAX_WRONG_CODES) { blockedUntil = Date.now() + 60_000; newCode(); }
      throw new HttpError(403, "That code is not right. Look at Settings on your computer.");
    }
    const token = crypto.randomBytes(32).toString("hex");
    store.updateSettings((s) => { s.sessions = [...s.sessions, sha(token)].slice(-10); });
    newCode();
    res.setHeader("set-cookie", `switchback=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`);
    return {};
  }

  const handler = (local) => async (req, res) => {
    const send = (status, body, type = "application/json; charset=utf-8", extra = {}) => {
      res.writeHead(status, { ...HEADERS, "content-type": type, ...extra });
      res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
    };
    try {
      // Checking Host and Origin stops other web pages from talking to this server.
      const here = req.socket.localPort;
      const hosts = local ? [`localhost:${here}`, `127.0.0.1:${here}`] : [`${lanHost}:${here}`];
      const host = req.headers.host || "";
      if (!hosts.includes(host)) throw new HttpError(403, "Wrong address.");
      if (req.headers.origin && req.headers.origin !== `http://${host}`) throw new HttpError(403, "Wrong origin.");

      const { pathname, searchParams } = new URL(req.url, `http://${host}`);
      if (req.method === "GET" && Object.hasOwn(STATIC, pathname)) {
        const [file, type] = STATIC[pathname];
        return send(200, fs.readFileSync(path.join(ROOT, "public", file)), type);
      }
      if (req.method === "POST" && pathname === "/api/pair" && !local) return send(200, pair(await readJson(req), res));
      if (!local && !paired(req)) throw new HttpError(401, "Enter the code from your computer.");

      if (req.method === "GET") {
        if (pathname === "/api/state") return send(200, overview(local));
        if (pathname === "/api/job") {
          const job = jobs.get(searchParams.get("id"));
          return send(200, job ? { status: job.status, error: job.error } : { status: "failed", error: "Switchback was restarted before the answer arrived. Try again." });
        }
        if (pathname === "/api/news") {
          const asked = searchParams.get("day");
          const day = isDate(asked) ? asked : today();
          const state = store.state();
          return send(200, await news(day, { kind: state.profile?.kind || "coding", level: readingLevel(state), words: studyWords(state, day), own: store.settings().feeds || [] }));
        }
        if (pathname === "/api/backup") return send(200, JSON.stringify(store.state(), null, 1), "application/json", { "content-disposition": `attachment; filename="switchback-${today()}.json"` });
        if (pathname === "/api/calendar") {
          const state = store.state();
          if (!state.profile) throw new InputError("Answer the questions first.");
          return send(200, calendarFile(state), "text/calendar; charset=utf-8", { "content-disposition": 'attachment; filename="switchback.ics"' });
        }
      }
      if (req.method === "POST") {
        const action = Object.hasOwn(SHARED, pathname) ? SHARED[pathname] : local && Object.hasOwn(LOCAL_ONLY, pathname) ? LOCAL_ONLY[pathname] : null;
        if (action) {
          const body = await readJson(req);
          const result = await action({ ...body, now: isDate(body.now) ? body.now : today() });
          return send(200, { ...result, ...overview(local) });
        }
      }
      throw new HttpError(404, "Not found.");
    } catch (error) {
      if (res.headersSent) return res.destroy();
      if (error instanceof HttpError) return send(error.status, { error: error.message });
      if (error instanceof InputError) return send(400, { error: error.message });
      console.error(error);
      return send(500, { error: "Something went wrong. The terminal shows the details." });
    }
  };

  const listen = (local, at, host) => new Promise((resolve, reject) => {
    const server = http.createServer(handler(local));
    server.once("error", reject);
    server.listen(at, host, () => { server.off("error", reject); resolve(server); });
  });

  async function setPhone(on) {
    if (on && !lan) {
      if (!lanHost) throw new InputError("No Wi-Fi or home network was found on this computer.");
      newCode();
      lan = await listen(false, main.address().port, lanHost).catch(() => {
        throw new InputError("Could not open the phone address. Check your firewall, then try again.");
      });
    } else if (!on && lan) {
      const old = lan;
      lan = null;
      old.close();
      old.closeAllConnections();
    }
  }

  const main = await listen(true, port, "127.0.0.1");
  if (store.settings().phone) await setPhone(true).catch((error) => console.error(`Phone access is off: ${error.message}`));

  return {
    url: `http://localhost:${main.address().port}`,
    phone: phoneInfo(),
    phoneInfo,
    close: async () => { await setPhone(false); main.close(); main.closeAllConnections(); },
  };
}
