// The Read tab. Your computer asks these public feeds directly, at most every few hours,
// and only while you use the tab. Nothing about you is sent.
import fs from "node:fs";
import path from "node:path";
import { httpsUrl, text } from "./clean.js";

// Levels: 0 starting out, 1 knows the basics, 2 wants the hard parts.
const HN = { name: "Hacker News", label: "News", url: "https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=30", for: ["coding", "web"], take: [0, 1, 2] };
const BEGINNERS = { name: "DEV", label: "News", url: "https://dev.to/api/articles?tag=beginners&top=7&per_page=20", for: ["coding", "web"], take: [1, 1, 0] };
export const FEEDS = [
  HN,
  { name: "freeCodeCamp", label: "Study", url: "https://www.freecodecamp.org/news/rss/", for: ["coding", "web"], take: [2, 1, 0] },
  BEGINNERS,
  { name: "Science News Explores", label: "Wild", url: "https://www.snexplores.org/feed", for: ["coding", "web", "other"], take: [1, 0, 0] },
  { name: "MDN", label: "Study", url: "https://developer.mozilla.org/en-US/blog/rss.xml", for: ["web"], take: [0, 1, 0] },
  { name: "web.dev", label: "Study", url: "https://web.dev/static/blog/feed.xml", for: ["web"], take: [0, 0, 1] },
  { name: "GitHub Engineering", label: "Study", url: "https://github.blog/engineering/feed/", for: ["coding", "web"], take: [0, 1, 1] },
  { name: "Cloudflare", label: "Study", url: "https://blog.cloudflare.com/rss/", for: ["coding", "web"], take: [0, 0, 1] },
  { name: "Stripe", label: "Study", url: "https://stripe.com/blog/feed.rss", for: ["coding"], take: [0, 0, 1] },
  { name: "Science News", label: "News", url: "https://www.sciencenews.org/feed", for: ["other"], take: [1, 2, 1] },
  { name: "MIT News", label: "News", url: "https://news.mit.edu/rss/feed", for: ["other"], take: [0, 1, 1] },
  { name: "Quanta Magazine", label: "Wild", url: "https://www.quantamagazine.org/feed/", for: ["coding", "web", "other"], take: [0, 1, 1] },
  { name: "Aeon", label: "Wild", url: "https://aeon.co/feed.rss", for: ["other"], take: [0, 0, 1] },
];
// Good any day, so the tab is never empty, even offline.
const CLASSICS = [
  { level: 1, kind: "Wild", from: "Google Research", t: "Nearly all binary searches and mergesorts are broken", u: "https://research.google/blog/extra-extra-read-all-about-it-nearly-all-binary-searches-and-mergesorts-are-broken/", why: "(low + high) / 2 overflowed on large arrays in Java for about nine years, and nobody noticed." },
  { level: 1, kind: "Study", from: "Stripe", t: "Designing APIs with idempotency", u: "https://stripe.com/blog/idempotency", why: "The same request arrives twice, the customer pays once." },
];
const FRESH_MS = 4 * 3600_000;
const MAX_BYTES = 6_000_000;
const REPO_PACKAGE = "https://raw.githubusercontent.com/junaid-ahmad-dev/switchback/main/package.json";

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "…", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", ndash: "–", mdash: "—" };
const decode = (s) => s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (all, e) => {
  if (e[0] !== "#") return ENTITIES[e.toLowerCase()] ?? all;
  const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
});
// Descriptions can be escaped HTML, so decode, drop the tags, then decode what was inside them.
const plain = (s) => decode(decode(s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")).replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
const short = (s, max) => (s.length <= max ? s : `${s.slice(0, max).replace(/\s+\S*$/, "")}…`);

/** Reads RSS and Atom. Anything it does not understand is skipped. */
export function parseFeed(xml) {
  const items = [];
  for (const [, , body] of xml.matchAll(/<(item|entry)\b[^>]*>([\s\S]*?)<\/\1>/g)) {
    const tag = (name) => new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`).exec(body)?.[1] || "";
    const link = plain(tag("link")) || decode(/<link\b[^>]*\bhref=["']([^"']+)/.exec(body)?.[1] || "");
    const time = Date.parse(plain(tag("pubDate") || tag("published") || tag("updated"))) || 0;
    const item = { t: short(plain(tag("title")), 160), u: httpsUrl(link), why: short(plain(tag("description") || tag("summary")), 220), time };
    if (item.t && item.u) items.push(item);
    if (items.length >= 30) break;
  }
  return items;
}

function parseHackerNews(json) {
  return (JSON.parse(json).hits || [])
    .map((h) => ({ t: short(text(h.title, 400), 160), u: httpsUrl(h.url) || `https://news.ycombinator.com/item?id=${Number(h.objectID)}`, why: `${Number(h.points) || 0} points and ${Number(h.num_comments) || 0} comments on Hacker News.`, points: Number(h.points) || 0, time: Date.parse(h.created_at) || 0 }))
    .filter((h) => h.t)
    .sort((a, b) => b.points - a.points);
}

const parseDev = (json) => JSON.parse(json)
  .map((a) => ({ t: short(text(a.title, 400), 160), u: httpsUrl(a.url), why: short(text(a.description, 600), 220), points: Number(a.public_reactions_count) || 0, time: Date.parse(a.published_at) || 0 }))
  .filter((a) => a.t && a.u)
  .sort((a, b) => b.points - a.points);

/** Where the reader is now: their own answer, one step up after half the plan, and their "too easy" or "too hard". */
export function readingLevel(state) {
  const tasks = Object.entries(state.plan?.days || {}).flatMap(([d, day]) => day.tasks.map((t) => Boolean(state.log[d]?.t?.[t.id])));
  const last = Object.keys(state.plan?.days || {}).sort().at(-1);
  const half = tasks.length > 0 && last === state.profile?.deadline && tasks.filter(Boolean).length / tasks.length >= 0.5;
  return Math.min(2, Math.max(0, ["zero", "some", "strong"].indexOf(state.profile?.stage || "zero") + (half ? 1 : 0) + (state.profile?.reading || 0)));
}

/** Words from the topics being studied. They only sort the list here. They are never sent anywhere. */
export function studyWords(state, today) {
  const days = state.plan?.days || {};
  const near = Object.keys(days).filter((d) => d <= today).sort().slice(-10);
  return [...new Set(near.flatMap((d) => [days[d].focus, ...days[d].tasks.map((t) => t.topic)]).join(" ").toLowerCase().match(/[a-z][a-z+#]{3,}/g) || [])]
    .filter((w) => !["revision", "mixed", "contest", "test", "with", "from", "your", "work", "review", "applications", "design", "story", "mock", "explaining", "study", "part", "maths"].includes(w))
    .map((w) => w.replace(/s$/, ""));
}
const fits = (item, words) => { const s = `${item.t} ${item.why}`.toLowerCase(); return words.some((w) => new RegExp(`\\b${w.replace(/[+#]/g, "\\$&")}`).test(s)); };

async function download(url, get) {
  const res = await get(url, { signal: AbortSignal.timeout(12_000), headers: { "user-agent": "Switchback study app" } });
  if (!res.ok) throw new Error(`status ${res.status}`);
  const chunks = [];
  let size = 0;
  for await (const c of res.body) { chunks.push(c); size += c.length; if (size > MAX_BYTES) break; }
  return Buffer.concat(chunks).toString("utf8");
}

export async function readFeed(feed, get = fetch) {
  const body = await download(feed.url, get);
  if (feed.url === HN.url) return parseHackerNews(body);
  return feed.url === BEGINNERS.url ? parseDev(body) : parseFeed(body);
}

const newer = (a, b) => {
  const [x, y] = [a, b].map((v) => String(v).split(".").map(Number));
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
};

export function openNews(dir, version, get = fetch) {
  const file = path.join(dir, "news.json");
  let running = null;
  const load = () => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return { at: 0, kind: "", days: {} }; } };

  async function refresh(today, { kind, level, words, own }) {
    const saved = load();
    const mark = JSON.stringify([kind, level, own]);
    if (saved.days[today] && saved.mark === mark && Date.now() - saved.at < FRESH_MS && !saved.failed) return saved;
    const feeds = [...own.map((url) => ({ name: new URL(url).hostname.replace(/^www\./, ""), label: "Yours", url, take: [2, 2, 2] })), ...FEEDS.filter((f) => f.for.includes(kind) && f.take[level])];
    // A link shown on an earlier day is not news again.
    const seen = new Set(Object.entries(saved.days).filter(([d]) => d !== today).flatMap(([, items]) => items.map((i) => i.u)));
    const answers = await Promise.allSettled(feeds.map((f) => readFeed(f, get)));
    const items = [];
    answers.forEach((a, i) => {
      if (a.status !== "fulfilled") return;
      const fresh = a.value.filter((y) => !seen.has(y.u));
      // Something on the topic they study now beats something newer.
      const best = [...fresh.filter((x) => fits(x, words)), ...fresh.filter((x) => !fits(x, words))];
      for (const x of best.slice(0, feeds[i].take[level])) {
        seen.add(x.u);
        items.push({ kind: feeds[i].label, from: feeds[i].name, t: x.t, u: x.u, why: x.why });
      }
    });
    const failed = answers.every((a) => a.status === "rejected");
    const next = { ...saved, at: Date.now(), mark, failed };
    if (!failed) next.days = Object.fromEntries(Object.entries({ ...saved.days, [today]: items }).sort().slice(-14));
    next.latest = await download(REPO_PACKAGE, get).then((s) => text(JSON.parse(s).version, 20), () => saved.latest || "");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(next), { mode: 0o600 });
    return next;
  }

  return async (today, reader) => {
    running ??= refresh(today, reader).finally(() => { running = null; });
    const saved = await running;
    return { days: saved.days, level: reader.level, classics: CLASSICS.filter((c) => reader.kind !== "other" && c.level <= reader.level), failed: Boolean(saved.failed), update: saved.latest && newer(saved.latest, version) ? saved.latest : "" };
  };
}
