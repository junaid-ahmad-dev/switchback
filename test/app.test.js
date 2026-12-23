import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { calendarFile } from "../src/calendar.js";
import { addDays, isDate, studyDates, today, weekday } from "../src/dates.js";
import { FEEDS, openNews, parseFeed, readingLevel } from "../src/news.js";
import { parseReply } from "../src/jobs.js";
import { handle } from "../src/mcp.js";
import { applyOp } from "../src/ops.js";
import { placePhases, shiftPlan } from "../src/plan.js";
import { contestTime } from "../src/starter.js";
import { lanAddress, startApp } from "../src/server.js";
import { openStore } from "../src/store.js";

const NOW = "2026-12-23";
const dirs = [];
const newStore = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "switchback-"));
  dirs.push(dir);
  return openStore(dir);
};
after(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

const PROFILE = { goal: "Get a backend job", kind: "coding", deadline: "2027-02-22", hours: 2, daysOff: [0], known: "Arrays", language: "English" };
const withPlan = (profile = {}) => {
  const store = newStore();
  applyOp(store, "profile", { profile: { ...PROFILE, ...profile } }, NOW);
  applyOp(store, "starter", {}, NOW);
  return store;
};
const REPLY = { title: "Backend in 60 days", summary: "Tight but possible.", phases: [{ title: "Base", weeks: 3, topics: ["HTTP"] }, { title: "Build", weeks: 6, topics: ["APIs"] }],
  milestones: [{ week: 2, title: "First API" }, { week: 40, title: "Too late" }],
  days: Array.from({ length: 7 }, (_, i) => ({ focus: `Day ${i + 1}`, key: "k", tasks: [{ kind: "learn", title: `Read ${i}`, min: 30, url: "javascript:alert(1)" }, { kind: "practice", title: `Solve ${i}`, min: 40, url: "https://example.com/a" }] })) };

test("dates skip days off and reject impossible days", () => {
  assert.deepEqual(studyDates("2026-12-26", 3, [0]), ["2026-12-26", "2026-12-28", "2026-12-29"]);
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(isDate("2026-02-30"), false);
});

test("phases fill the whole time without gaps", () => {
  const phases = placePhases([{ title: "A", weeks: 1 }, { title: "B", weeks: 50 }, { title: "C", weeks: 1 }], NOW, "2027-01-05");
  assert.equal(phases[0].from, NOW);
  assert.equal(phases[2].to, "2027-01-05");
  phases.slice(1).forEach((p, i) => assert.equal(p.from, addDays(phases[i].to, 1)));
  for (const n of [1, 2, 5, 10]) for (const deadline of [addDays(NOW, 1), addDays(NOW, 3), addDays(NOW, 90)]) {
    for (const p of placePhases(Array.from({ length: n }, (_, i) => ({ title: `P${i}`, weeks: i + 1 })), NOW, deadline)) assert.ok(p.from <= p.to);
  }
});

test("the ready-made roadmap respects days off, the deadline and known topics", () => {
  const { plan } = withPlan().state();
  const dates = Object.keys(plan.days);
  assert.ok(dates.length > 40);
  assert.ok(dates.every((d) => weekday(d) !== 0 && d >= NOW && d <= PROFILE.deadline));
  assert.ok(Object.values(plan.days).every((d) => d.focus !== "Arrays"));
  assert.ok(Object.values(plan.days).some((d) => d.focus === "DP"));
  const own = withPlan({ kind: "other", topics: "Probability, Regression", known: "" }).state();
  assert.ok(Object.values(own.plan.days).some((d) => d.focus === "Regression"));
  assert.throws(() => withPlan({ kind: "other", topics: "" }), /topics/);
});

test("the ready-made roadmap is full, and changes with the answers", () => {
  const full = withPlan({ known: "", daysOff: [], hours: 3 }).state();
  const days = Object.entries(full.plan.days);
  const kinds = (d) => d.tasks.map((t) => t.kind);
  for (const [date, d] of days.slice(1)) assert.equal(kinds(d).includes("contest"), Boolean(contestTime(date)), date);
  assert.ok(days.filter(([, d]) => !kinds(d).includes("contest")).every(([, d]) => kinds(d).includes("practice")));
  const lessons = days.flatMap(([, d]) => d.tasks.filter((t) => t.kind === "work"));
  assert.ok(lessons.length >= 10 && lessons.every((t) => full.lessons[t.id].questions.length === 3 && full.lessons[t.id].read));
  assert.ok(days.at(-3)[1].tasks.some((t) => t.kind === "apply"));
  assert.ok(!Object.values(withPlan({ jobs: false }).state().plan.days).some((d) => kinds(d).includes("apply")));
  const tasks = (p) => Object.values(withPlan(p).state().plan.days).reduce((n, d) => n + d.tasks.length, 0);
  assert.ok(tasks({ hours: 0.5 }) < tasks({ hours: 3 }));
  const videos = (p) => Object.values(withPlan({ known: "", ...p }).state().plan.days).flatMap((d) => d.tasks).filter((t) => /C\+\+/.test(t.title)).length;
  assert.ok(videos({ code: "C++" }) > 0);
  assert.equal(videos({ code: "Python" }), 0);
  for (const kind of ["coding", "web", "other"]) for (const n of [1, 2, 8, 30, 400]) for (const hours of [0.5, 2, 6]) {
    const { plan, profile } = withPlan({ kind, topics: "A, B, C", hours, deadline: addDays(NOW, n), known: "" }).state();
    assert.equal(Object.keys(plan.days).length, studyDates(NOW, 999, profile.daysOff, profile.deadline).length);
    assert.ok(Object.values(plan.days).every((d) => d.tasks.length && d.focus));
    assert.ok(plan.phases.every((p) => p.from <= p.to) && plan.milestones.every((m) => isDate(m.date)));
  }
});

test("closing a day without an AI gives a plain report", () => {
  const store = withPlan();
  const first = Object.values(store.state().plan.days)[0].tasks.filter((t) => t.kind === "practice")[0];
  applyOp(store, "mark", { id: first.id, status: "stuck", date: NOW }, NOW);
  applyOp(store, "close", { date: NOW }, NOW);
  const { summary } = store.state().log[NOW];
  assert.ok(summary.includes(`Needed help: ${first.title}`));
  assert.match(summary, /Start with/);
});

test("the news fits the reader's level and topics", async () => {
  const rss = (site) => `<rss><channel><item><title>Old ${site}</title><link>https://a.dev/${site}/1</link></item><item><title><![CDATA[Arrays &amp; more]]></title><link>https://a.dev/${site}/2</link><description>&lt;p&gt;Hi &lt;b&gt;there&lt;/b&gt;&lt;/p&gt;&lt;script&gt;</description></item><item><title>Bad</title><link>javascript:alert(1)</link></item></channel></rss>`;
  assert.deepEqual(parseFeed(rss("x")).map((i) => [i.t, i.u, i.why]), [["Old x", "https://a.dev/x/1", ""], ["Arrays & more", "https://a.dev/x/2", "Hi there"]]);
  assert.equal(parseFeed('<feed><entry><title>Atom</title><link href="https://a.dev/z"/></entry></feed>')[0].u, "https://a.dev/z");

  const asked = [];
  const get = async (url) => {
    asked.push(url);
    if (url.includes("package.json")) return new Response('{"version":"9.0.0"}');
    if (url.includes("algolia")) return new Response('{"hits":[]}');
    if (url.includes("dev.to")) return new Response("not json");
    return new Response(rss(new URL(url).hostname));
  };
  const store = withPlan({ known: "" });
  assert.equal(readingLevel(store.state()), 0);
  const news = openNews(store.dir, "0.2.0", get);
  const beginner = await news(NOW, { kind: "coding", level: 0, words: ["array"], own: [] });
  assert.equal(beginner.days[NOW][0].t, "Arrays & more");
  assert.ok(!asked.some((u) => u.includes("cloudflare")));
  assert.equal(beginner.update, "9.0.0");
  assert.deepEqual(beginner.classics, []);
  const count = asked.length;
  await news(NOW, { kind: "coding", level: 0, words: ["array"], own: [] });
  assert.equal(asked.length, count, "the same day is not downloaded twice");
  await news(NOW, { kind: "coding", level: 2, words: [], own: [] });
  assert.ok(asked.some((u) => u.includes("cloudflare")));
  assert.ok(!asked.slice(count).some((u) => u.includes("freecodecamp")));

  applyOp(store, "reading", { step: 1 }, NOW);
  applyOp(store, "reading", { step: 1 }, NOW);
  assert.equal(readingLevel(store.state()), 2);
  for (const kind of ["coding", "web", "other"]) for (const level of [0, 1, 2]) assert.ok(FEEDS.filter((f) => f.for.includes(kind) && f.take[level]).length >= 2);
  const offline = await openNews(newStore().dir, "0.2.0", async () => { throw new Error("offline"); })(NOW, { kind: "coding", level: 1, words: [], own: [] });
  assert.ok(offline.failed && offline.classics.length);
});

test("problems that needed help come back after 2, 7 and 21 days", () => {
  const store = withPlan();
  const task = Object.values(store.state().plan.days)[0].tasks.find((t) => t.kind === "practice");
  const due = () => store.state().reviews[task.id]?.due;
  applyOp(store, "mark", { id: task.id, status: "hint", date: NOW }, NOW);
  assert.equal(due(), addDays(NOW, 2));
  for (const n of [7, 21]) { applyOp(store, "redo", { id: task.id, status: "self", date: NOW }, NOW); assert.equal(due(), addDays(NOW, n)); }
  applyOp(store, "redo", { id: task.id, status: "self", date: NOW }, NOW);
  assert.equal(due(), undefined);
  applyOp(store, "mark", { id: task.id, status: "stuck", date: NOW }, NOW);
  applyOp(store, "mark", { id: task.id, status: "", date: NOW }, NOW);
  assert.equal(due(), undefined);
});

test("moving a slipped plan keeps every day, its order and finished work", () => {
  const store = withPlan();
  const before = store.state();
  const dates = Object.keys(before.plan.days).sort();
  applyOp(store, "mark", { id: before.plan.days[dates[0]].tasks[0].id, status: "done", date: NOW }, NOW);
  const later = dates[4];
  store.update((s) => { shiftPlan(s, later); });
  const after = store.state().plan.days;
  assert.equal(Object.keys(after).length, dates.length);
  assert.ok(after[dates[0]]);
  assert.equal(after[dates[1]], undefined);
  assert.deepEqual(after[later], before.plan.days[dates[1]]);
});

test("replies are read from messy text, and cut ones are refused", () => {
  assert.deepEqual(parseReply('Sure!\n```json\n{"a": 1}\n```\nGood luck'), { a: 1 });
  assert.throws(() => parseReply('{"a": [1, 2'), /JSON/);
  assert.throws(() => parseReply('{"a": [1, {"b": 2}'), /cut short/);
});

test("unsafe links and strange ids never reach the plan", () => {
  const store = newStore();
  const deadline = addDays(today(), 60);
  applyOp(store, "profile", { profile: { ...PROFILE, deadline } }, today());
  handle(store, { id: 1, method: "tools/call", params: { name: "save_result", arguments: { job: "roadmap", result: JSON.stringify(REPLY) } } });
  const state = store.state();
  const day = Object.values(state.plan.days)[0];
  assert.equal(day.tasks[0].url, "");
  assert.equal(day.tasks[1].url, "https://example.com/a");
  assert.equal(state.plan.milestones.at(-1).date, deadline);
  assert.throws(() => applyOp(store, "mark", { id: "__proto__", status: "done" }, NOW), /no longer/);
  assert.throws(() => applyOp(store, "constructor", {}, NOW), /Unknown/);
});

test("a backup restores to the same data", () => {
  const store = withPlan();
  const id = Object.values(store.state().plan.days)[0].tasks[1].id;
  applyOp(store, "mark", { id, status: "hint", date: NOW }, NOW);
  applyOp(store, "saveApp", { app: { company: "Acme", status: "Applied", date: NOW } }, NOW);
  const saved = store.state();
  const other = newStore();
  applyOp(other, "restore", { backup: JSON.parse(JSON.stringify(saved)) }, NOW);
  const restored = other.state();
  assert.deepEqual(restored.plan, saved.plan);
  assert.deepEqual(restored.reviews, saved.reviews);
  assert.equal(restored.log[NOW].t[id], "hint");
  assert.equal(restored.apps[0].company, "Acme");
  assert.throws(() => applyOp(other, "restore", { backup: { hello: 1 } }, NOW), /not a Switchback/);
  assert.equal(other.state().apps.length, 1);
});

test("two processes writing at once lose nothing", async () => {
  const store = newStore();
  const script = `import { openStore } from ${JSON.stringify(new URL("../src/store.js", import.meta.url).href)};
    const s = openStore(process.argv[1]); for (let i = 0; i < 60; i++) s.update((d) => { d.apps.push({ i }); });`;
  await Promise.all([1, 2, 3].map(() => new Promise((ok, no) => {
    spawn(process.execPath, ["--input-type=module", "-e", script, store.dir], { stdio: "inherit" }).on("exit", (c) => (c ? no(new Error(`exit ${c}`)) : ok()));
  })));
  assert.equal(store.state().apps.length, 180);
  assert.equal(store.state().rev, 180);
});

test("the calendar file has a weekly rule and short lines", () => {
  const { profile, plan } = withPlan().state();
  const ics = calendarFile({ profile: { ...profile, goal: "नौकरी, और बहुत लंबा लक्ष्य जो एक लाइन में नहीं आता" }, plan });
  assert.match(ics, /RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA;UNTIL=20270222T235959/);
  assert.match(ics, /DTSTART:20261223T190000/);
  assert.ok(ics.split("\r\n").every((l) => Buffer.byteLength(l) <= 75));
});

test("the phone address skips virtual adapters", () => {
  const ip = (address) => [{ family: "IPv4", internal: false, address }];
  assert.equal(lanAddress({ "vEthernet (WSL)": ip("172.20.0.1"), Ethernet: ip("10.0.0.4"), "Wi-Fi": ip("192.168.1.7") }), "192.168.1.7");
  assert.equal(lanAddress({ eth0: ip("8.8.8.8") }), "");
});

/* ---------- the running app ---------- */
const call = (url, method = "GET", body, headers = {}) => new Promise((ok, no) => {
  const req = http.request(url, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...headers } }, (res) => {
    let data = "";
    res.on("data", (c) => { data += c; }).on("end", () => ok({ status: res.statusCode, headers: res.headers, json: () => JSON.parse(data), text: data }));
  });
  req.on("error", no);
  req.end(body && JSON.stringify(body));
});

/** Stands in for the Claude and OpenAI servers and records what it was sent. */
async function fakeAi(reply) {
  const seen = [];
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    seen.push({ url: req.url, headers: req.headers, body: body && JSON.parse(body) });
    const key = req.headers["x-api-key"] || req.headers.authorization;
    if (!/good/.test(key)) { res.writeHead(401).end('{"error":{"message":"bad key"}}'); return; }
    if (req.url === "/v1/models") { res.end(JSON.stringify({ data: [{ id: "claude-opus-5-6" }, { id: "gpt-6.3-astra" }] })); return; }
    const out = reply();
    const half = Math.floor(out.text.length / 2);
    const parts = [out.text.slice(0, half), out.text.slice(half)];
    const events = req.url === "/v1/messages"
      ? [...parts.map((text) => ({ type: "content_block_delta", delta: { type: "text_delta", text } })), { type: "message_delta", delta: { stop_reason: out.stop || "end_turn" } }]
      : [...parts.map((delta) => ({ type: "response.output_text.delta", delta })), { type: "response.completed" }];
    const raw = Buffer.from(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""));
    // Odd-sized chunks split events and letters in the middle, as a real network does.
    for (let i = 0; i < raw.length; i += 101) res.write(raw.subarray(i, i + 101));
    res.end();
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { seen, url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

test("an API key writes the roadmap with either service", async (t) => {
  let answer = { text: JSON.stringify({ ...REPLY, title: "योजना" }) };
  const ai = await fakeAi(() => answer);
  Object.assign(process.env, { SWITCHBACK_CLAUDE_URL: ai.url, SWITCHBACK_OPENAI_URL: ai.url });
  const store = newStore();
  const app = await startApp({ port: 0, store, lanHost: "" });
  t.after(async () => { delete process.env.SWITCHBACK_CLAUDE_URL; delete process.env.SWITCHBACK_OPENAI_URL; ai.close(); await app.close(); });
  const post = (p, body) => call(app.url.replace("localhost", "127.0.0.1") + p, "POST", { now: NOW, ...body });
  const finish = async (id) => {
    for (;;) {
      const job = (await call(`${app.url.replace("localhost", "127.0.0.1")}/api/job?id=${id}`)).json();
      if (job.status !== "running") return job;
      await new Promise((r) => setTimeout(r, 20));
    }
  };

  await post("/api/op", { op: "profile", args: { profile: PROFILE } });
  assert.match((await post("/api/ai", { job: "roadmap" })).json().error, /Connect/);
  assert.match((await post("/api/settings", { provider: "claude", key: "wrong" })).json().error, /did not accept/);
  assert.equal(store.settings().provider, "");

  const connected = await post("/api/settings", { provider: "claude", key: "good-1" });
  assert.equal(connected.json().meta.provider, "claude");
  assert.ok(!connected.text.includes("good-1"), "the key is never sent back");
  assert.equal((await finish((await post("/api/ai", { job: "roadmap" })).json().id)).status, "done");
  assert.equal(store.state().plan.title, "योजना");
  assert.equal(ai.seen.at(-1).headers["anthropic-version"], "2026-10-21");

  await post("/api/settings", { provider: "chatgpt", key: "good-2" });
  answer = { text: "Good day. Tomorrow, start with one problem." };
  assert.equal((await finish((await post("/api/ai", { job: "review", args: { date: NOW } })).json().id)).status, "done");
  assert.equal(ai.seen.at(-1).url, "/v1/responses");
  assert.match(store.state().log[NOW].review, /one problem/);

  await post("/api/settings", { provider: "claude" });
  answer = { text: '{"days": [', stop: "max_tokens" };
  const failed = await finish((await post("/api/ai", { job: "week" })).json().id);
  assert.match(failed.error, /ran out of room/);
});

test("copy and paste does the same job without an account", async (t) => {
  const store = newStore();
  const app = await startApp({ port: 0, store, lanHost: "" });
  t.after(() => app.close());
  const base = app.url.replace("localhost", "127.0.0.1");
  const post = (p, body) => call(base + p, "POST", { now: NOW, ...body });
  await post("/api/op", { op: "profile", args: { profile: PROFILE } });
  const { prompt } = (await post("/api/brief", { job: "roadmap" })).json();
  assert.match(prompt, /Get a backend job/);
  assert.match((await post("/api/reply", { job: "roadmap", reply: "I cannot" })).json().error, /no JSON/);
  assert.equal(store.state().plan, null);
  await post("/api/reply", { job: "roadmap", reply: JSON.stringify(REPLY) });
  assert.equal(Object.keys(store.state().plan.days).length, 7);
  const week = (await post("/api/brief", { job: "week" })).json().prompt;
  assert.match(week, /in this order: 2026-12-31, 2027-01-01, 2027-01-02, 2027-01-04/);
  await post("/api/reply", { job: "week", reply: JSON.stringify(REPLY) });
  assert.equal(Object.keys(store.state().plan.days).length, 14);
});

test("other websites and unpaired phones are kept out", async (t) => {
  const store = newStore();
  // 127.0.0.2 stands in for the Wi-Fi address.
  const app = await startApp({ port: 0, store, lanHost: "127.0.0.2" });
  t.after(() => app.close());
  const base = app.url.replace("localhost", "127.0.0.1");
  const op = { op: "profile", args: { profile: PROFILE }, now: NOW };
  assert.equal((await call(`${base}/api/state`, "GET", null, { host: "evil.example" })).status, 403);
  assert.equal((await call(`${base}/api/op`, "POST", op, { origin: "https://evil.example" })).status, 403);
  assert.equal((await call(`${base}/api/op`, "POST", op, { "content-type": "text/plain" })).status, 415);
  assert.equal((await call(`${base}/../package.json`)).status, 404);

  const { phone } = (await call(`${base}/api/phone`, "POST", { on: true })).json().meta;
  assert.equal((await call(phone.url)).status, 200);
  assert.equal((await call(`${phone.url}/api/state`)).status, 401);
  assert.equal((await call(`${phone.url}/api/op`, "POST", op)).status, 401);
  assert.equal((await call(`${phone.url}/api/pair`, "POST", { code: "nope" })).status, 403);
  const paired = await call(`${phone.url}/api/pair`, "POST", { code: phone.code });
  const cookie = paired.headers["set-cookie"][0].split(";")[0];
  const seen = await call(`${phone.url}/api/state`, "GET", null, { cookie });
  assert.equal(seen.status, 200);
  assert.equal(seen.json().meta.phone, undefined);
  assert.equal((await call(`${phone.url}/api/settings`, "POST", { provider: "" }, { cookie })).status, 404);
  assert.equal((await call(`${phone.url}/api/pair`, "POST", { code: phone.code })).status, 403, "a code works once");

  for (let i = 0; i < 5; i++) await call(`${phone.url}/api/pair`, "POST", { code: "nope" });
  assert.equal((await call(`${phone.url}/api/pair`, "POST", { code: app.phoneInfo().code })).status, 429);
  await call(`${base}/api/phone`, "POST", { on: false });
  assert.deepEqual(store.settings().sessions, []);
});

test("an assistant can read the plan, write a lesson and mark a task", async () => {
  const store = withPlan({ deadline: addDays(today(), 60) });
  const child = spawn(process.execPath, ["bin/switchback.js", "mcp"], { cwd: new URL("..", import.meta.url), env: { ...process.env, SWITCHBACK_DATA: store.dir } });
  const waiting = new Map();
  let buffer = "";
  child.stdout.on("data", (c) => {
    buffer += c;
    const lines = buffer.split("\n");
    buffer = lines.pop();
    for (const l of lines) { const m = JSON.parse(l); waiting.get(m.id)(m.result); }
  });
  let n = 0;
  const rpc = (method, params) => new Promise((ok) => { waiting.set(++n, ok); child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: n, method, params })}\n`); });
  const tool = async (name, args = {}) => (await rpc("tools/call", { name, arguments: args }));
  assert.equal((await rpc("initialize", { protocolVersion: "2025-06-18" })).protocolVersion, "2025-06-18");
  assert.equal((await rpc("tools/list")).tools.length, 4);
  assert.match((await tool("get_plan")).content[0].text, /Get a backend job/);
  const task = Object.values(store.state().plan.days)[0].tasks[0];
  assert.match((await tool("get_brief", { job: "lesson", task_id: task.id })).content[0].text, /one short lesson/);
  assert.equal((await tool("save_result", { job: "lesson", task_id: task.id, result: "{}" })).isError, true);
  await tool("save_result", { job: "lesson", task_id: task.id, result: JSON.stringify({ title: "T", read: "Text", points: ["p"], questions: [{ q: "Q?", a: "A" }] }) });
  await tool("mark_task", { task_id: task.id, status: "done" });
  assert.equal(store.state().lessons[task.id].title, "T");
  assert.equal(Object.values(store.state().log)[0].t[task.id], "done");
  child.kill();
});
