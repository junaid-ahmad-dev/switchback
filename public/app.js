// The whole interface. The server owns the data; this file draws it and sends changes.
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const view = $("view");

/* ---------- dates ---------- */
const pad = (n) => String(n).padStart(2, "0");
const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dateOf = (iso) => { const [y, m, d] = iso.split("-").map(Number); return new Date(y, m - 1, d); };
const addDays = (iso, n) => { const d = dateOf(iso); d.setDate(d.getDate() + n); return isoOf(d); };
const todayIso = () => isoOf(new Date());
const nice = (iso, o = { day: "numeric", month: "short" }) => dateOf(iso).toLocaleDateString("en-GB", o);
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/* ---------- what the page remembers ---------- */
const memory = {
  get(key, fallback) { try { return JSON.parse(localStorage.getItem(`switchback.${key}`)) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { value === null ? localStorage.removeItem(`switchback.${key}`) : localStorage.setItem(`switchback.${key}`, JSON.stringify(value)); } catch { /* private mode */ } },
};
let state = null;
let meta = null;
let now = todayIso();
let shown = now;        // the day open on Today
let openStep = null;    // null opens the next unfinished step, "none" closes all
let filter = "";
let models = [];
const drafts = new Map();   // text being typed, kept across redraws
const opened = new Set();   // which <details> are open
let setup = memory.get("setup", null);

/* ---------- talking to the server ---------- */
class ApiError extends Error { constructor(status, message) { super(message); this.status = status; } }

async function api(path, body) {
  let res;
  try {
    res = await fetch(path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, now: todayIso() }) } : {});
  } catch {
    throw new ApiError(0, "Switchback is not reachable. Is it still running on your computer?");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error || "Something went wrong.");
  if (data.state) ({ state, meta } = data);
  return data;
}

let noticeTimer;
function say(message) {
  clearTimeout(noticeTimer);
  $("notice").textContent = message;
  $("notice").hidden = !message;
  if (message) noticeTimer = setTimeout(() => { $("notice").hidden = true; }, 8000);
}

/** Runs an action, redraws, and shows the reason if it fails. */
async function run(action) {
  try {
    const result = await action();
    draw();
    return result ?? true;
  } catch (error) {
    if (error.status === 401) drawPair();
    else { draw(); say(error.message); }
    return false;
  }
}
const op = (name, args) => run(() => api("/api/op", { op: name, args }));

/* ---------- AI: with an account, or by copy and paste ---------- */
const isRunning = (job, id) => meta.running.some((r) => r.name === job && (r.args.id || "") === (id || ""));

function aiButton(job, args, label, className = "pri") {
  if (isRunning(job, args.id)) return `<p class="wait" role="status">${esc(meta.providerName)} is working on it. You can leave this page.</p>`;
  const data = `data-job="${job}" data-args="${esc(JSON.stringify(args))}"`;
  return `<span class="b"><button class="${className}" ${data} data-act="ai">${esc(label)}</button>${meta.provider ? `<button class="quiet" ${data} data-act="paste">Copy and paste instead</button>` : ""}</span>`;
}

async function startAi(job, args) {
  if (!meta.provider) return openPaste(job, args);
  const started = await run(() => api("/api/ai", { job, args }));
  if (!started) return false;
  await refresh();
  return watchJob(started.id);
}

async function watchJob(id) {
  for (;;) {
    await new Promise((r) => setTimeout(r, 1500));
    let job;
    try { job = await api(`/api/job?id=${id}`); } catch { continue; }
    if (job.status === "running") continue;
    await refresh(true);
    if (job.status === "failed") say(job.error);
    return job.status === "done";
  }
}

let pasteDone = null;
async function openPaste(job, args) {
  let prompt;
  try { ({ prompt } = await api("/api/brief", { job, args })); } catch (error) { say(error.message); return false; }
  $("paste").innerHTML = `<div class="stack">
    <div class="b wide"><h2 id="paste-title">Use any chat, free plans too</h2><button data-act="close-paste">Close</button></div>
    <div><p class="label">1. Copy this request</p><textarea id="paste-prompt" rows="5" readonly>${esc(prompt)}</textarea><p style="margin-top:10px"><button class="pri" data-act="copy">Copy</button></p></div>
    <div><p class="label">2. Paste it into your chat</p><p class="b"><a class="button" href="https://claude.ai/new" target="_blank" rel="noopener">Open Claude</a><a class="button" href="https://chatgpt.com/" target="_blank" rel="noopener">Open ChatGPT</a></p></div>
    <div><label for="paste-reply">3. Paste the whole answer here</label><textarea id="paste-reply" rows="5"></textarea><p class="error" id="paste-error" role="alert"></p><p style="margin-top:10px"><button class="pri" data-act="save-paste" data-job="${job}" data-args="${esc(JSON.stringify(args))}">Save the answer</button></p></div>
  </div>`;
  $("paste").showModal();
  return new Promise((resolve) => { pasteDone = resolve; });
}
$("paste").addEventListener("close", () => { pasteDone?.(false); pasteDone = null; });

async function copyText(field, button) {
  field.select();
  let ok = true;
  // The clipboard API is missing on a phone here, because the address is plain http.
  if (navigator.clipboard) await navigator.clipboard.writeText(field.value).catch(() => { ok = document.execCommand("copy"); });
  else ok = document.execCommand("copy");
  button.textContent = ok ? "Copied" : "Press and hold the text to copy it";
}

/* ---------- plan helpers ---------- */
const KIND = { learn: "Lecture", practice: "Practice", work: "Your own work", build: "Development", dev: "Development", cs: "CS basics", design: "System design", maths: "Maths", story: "Interview stories", mock: "Mock interview", contest: "Contest", test: "Test", review: "Review", apply: "Applications" };
const WEIGHT = { self: 1, hint: 0.6, stuck: 0.2, done: 1 };
const logOf = (d) => state.log[d] || {};
const marked = (d, id) => logOf(d).t?.[id] || "";
const redone = (d, id) => logOf(d).r?.[id] || "";
const active = (d) => Object.keys(logOf(d).t || {}).length > 0 || Object.keys(logOf(d).r || {}).length > 0 || Boolean(logOf(d).closed);
const planned = () => Object.keys(state.plan?.days || {}).sort();
const everyTask = () => planned().flatMap((date) => state.plan.days[date].tasks.map((task) => ({ date, task })));
const isStudyDay = (d) => !state.profile.daysOff.includes(dateOf(d).getDay()) || Boolean(state.plan?.days[d]);
const daysApart = (a, b) => Math.round((dateOf(b) - dateOf(a)) / 864e5);
const clamp = (d) => (d < state.profile.start ? state.profile.start : d > state.profile.deadline ? state.profile.deadline : d);
const long = (iso) => nice(iso, { day: "numeric", month: "long" });

/** Every problem with its newest result, so solving it later clears an old "stuck". */
function problems() {
  const all = new Map();
  for (const { date, task } of everyTask()) if (task.kind === "practice") all.set(task.id, { task, date, status: marked(date, task.id) });
  for (const d of Object.keys(state.log).sort()) for (const [id, s] of Object.entries(state.log[d].r || {})) if (all.has(id)) all.get(id).status = s;
  return all;
}

/** Missing one day is fine, so a streak ends only after two missed study days in a row. */
function streak() {
  let n = 0;
  let missed = 0;
  for (let d = active(now) ? now : addDays(now, -1); d >= state.profile.start; d = addDays(d, -1)) {
    if (active(d)) { n++; missed = 0; } else if (isStudyDay(d) && ++missed > 1) break;
  }
  return n;
}

function planName() {
  const days = daysApart(state.profile.start, state.profile.deadline) + 1;
  const words = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve"];
  const [n, unit] = days < 12 ? [days, "day"] : days < 25 ? [Math.round(days / 7), "week"] : [Math.round(days / 30.4), "month"];
  return `${words[n] || n}-${unit} plan`;
}

function prose(source) {
  return String(source || "").split(/```[\w+#-]*\n?/).map((part, i) => {
    if (i % 2) return `<pre>${esc(part.replace(/\n$/, ""))}</pre>`;
    return part.split(/\n\s*\n/).map((block) => {
      const b = block.trim();
      if (!b) return "";
      const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/`([^`\n]+)`/g, "<code>$1</code>");
      const [first, ...rest] = b.split("\n");
      if (/^#+ /.test(first)) return `<h3>${inline(first.replace(/^#+ /, ""))}</h3>${rest.length ? `<p>${inline(rest.join("\n").trim())}</p>` : ""}`;
      if (b.split("\n").every((l) => /^[-*] /.test(l))) return `<ul>${b.split("\n").map((l) => `<li>${inline(l.slice(2))}</li>`).join("")}</ul>`;
      return `<p>${inline(b)}</p>`;
    }).join("");
  }).join("");
}

const typed = (key, saved) => esc(drafts.has(key) ? drafts.get(key) : saved ?? "");
const fold = (key, title, body) => `<details data-fold="${esc(key)}" ${opened.has(key) ? "open" : ""}><summary>${esc(title)}</summary>${body}</details>`;
const aiName = () => meta.providerName || "AI";

/* ---------- Today ---------- */
const search = (site, words) => (site === "video" ? "https://www.youtube.com/results?search_query=" : "https://www.google.com/search?q=") + encodeURIComponent(words);
const outside = (url, label) => `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(label)}</a>`;
const explain = (what) => `<button class="quiet" data-act="ask" data-text="${esc(what)}">Explain</button>`;

/** One task. from is the day an older problem was planned for. */
function taskRow(task, date, from = "") {
  const status = from ? redone(date, task.id) : marked(date, task.id);
  const mark = (value, label) => `<button data-act="${from ? "redo" : "mark"}" data-id="${task.id}" data-status="${status === value && !from ? "" : value}" aria-pressed="${status === value}">${label}</button>`;
  const label = from ? `From ${long(from)}` : task.own ? "Your task" : task.kind === "practice" ? (task.topic === "Mixed" && !status ? "Work out the topic yourself" : task.topic) : KIND[task.kind];
  return `<div class="t"><small>${esc(label)}</small><p class="n">${task.url ? outside(task.url, task.title) : esc(task.title)}</p>${!task.url && task.find ? `<p class="links">${outside(search("video", task.find), "Find a video")} or ${outside(search("page", task.find), "an article")}</p>` : ""}
    <div class="b">${task.kind === "practice" ? mark("self", "Solved alone") + mark("hint", "Used a hint") + mark("stuck", "Stuck") + `<button data-act="timer" data-name="${esc(task.title)}">30 min timer</button>` : mark("done", status ? "Done ✓" : "Mark done")}${task.own ? `<button class="quiet" data-act="remove-task" data-id="${task.id}">Remove</button>` : ""}${["contest", "test", "apply", "review"].includes(task.kind) || task.own ? "" : explain(task.title)}</div></div>`;
}

function lectureRow(task, date) {
  const seen = marked(date, task.id);
  return `<div class="l">${outside(task.url || search("video", task.find || task.title), task.title).replace("</a>", `<small>${esc(task.url ? task.why : task.why || "Choose one good video or chapter")}</small></a>`)}<button data-act="mark" data-id="${task.id}" data-status="${seen ? "" : "done"}" aria-pressed="${Boolean(seen)}">${seen ? (task.url ? "Watched ✓" : "Done ✓") : task.url ? "Mark watched" : "Mark done"}</button></div>`;
}

function feedbackBox(title, body) {
  const score = /^\D{0,30}?(\d+(?:\.\d+)?)\s*(?:\/|out of)\s*10\b[.\s]*/i.exec(body);
  return `<div class="fb"><small>${esc(title)}</small>${score ? `<div class="num">${score[1]} / 10</div>` : ""}${prose(score ? body.slice(score[0].length) : body)}</div>`;
}

function lessonPart(task, date) {
  const lesson = state.lessons[task.id];
  const seen = marked(date, task.id);
  const done = `<button data-act="mark" data-id="${task.id}" data-status="${seen ? "" : "done"}" aria-pressed="${Boolean(seen)}">${seen ? "Done ✓" : "Mark done"}</button>`;
  if (!lesson) return `<div class="t"><small>${esc(task.topic || KIND.work)}</small><p class="n">${esc(task.title)}</p>${task.why ? `<p>${esc(task.why)}</p>` : ""}<div>${aiButton("lesson", { id: task.id }, "Write this lesson for me")}</div><div class="b">${done}${explain(task.title)}</div></div>`;
  const key = `lesson.${task.id}`;
  const box = (k, label, saved, rows, title, body) => {
    const text = typed(`${key}.${k}`, saved);
    return `<div class="q"><label for="${key}.${k}">${label}</label><textarea id="${key}.${k}" data-draft="${key}.${k}" data-lesson="${task.id}" rows="${rows}">${text}</textarea>${body ? `<div data-after ${text.trim() ? "" : "hidden"}>${fold(`${key}.${k}.a`, title, body)}</div>` : ""}</div>`;
  };
  return `<div class="read"><h3 style="margin-top:4px">${esc(lesson.title)}</h3>${prose(lesson.read)}</div>
    ${box("n", "Your notes, in your own words", lesson.mine, 5, "Compare with the key points", lesson.points.length ? `<ul>${lesson.points.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : "")}
    ${lesson.questions.map((q, i) => box(i, `${i + 1}. ${esc(q.q)}`, q.mine, 3, "Show a model answer", q.a ? `<p>${esc(q.a)}</p>` : "")).join("")}
    <div class="b nx">${aiButton("check", { id: task.id }, "Check my answers")}${done}${explain(lesson.title)}</div>
    ${lesson.feedback ? feedbackBox("Quick check", lesson.feedback) : ""}`;
}

const FIVE_MOVES = `<ol><li>Read the constraints. n up to 20 suggests backtracking, 10<sup>5</sup> suggests O(n log n).</li><li>Think of the brute force. Which work repeats?</li><li>Do 3 small examples by hand.</li><li>Flip it: binary search on the answer? Start from the end?</li><li>Would sorting make it easier?</li></ol>`;

/** The steps of a day, always in the same order. ok means there is nothing left to do in it. */
function path(date) {
  const day = state.plan.days[date];
  const tasks = day?.tasks || [];
  const busy = Boolean(logOf(date).busy);
  const pick = (...kinds) => tasks.filter((t) => kinds.includes(t.kind) && !t.own);
  const all = (list) => list.length > 0 && list.every((t) => marked(date, t.id));
  const rows = (list) => list.map((t) => taskRow(t, date)).join("");
  const steps = [];
  const contest = pick("contest", "test");
  const learn = pick("learn");
  const practice = pick("practice");
  const work = pick("work");
  const second = tasks.filter((t) => t.own || !["contest", "test", "learn", "practice", "work", "apply"].includes(t.kind));
  const apply = pick("apply");

  if (busy) {
    const one = (practice.length ? practice : tasks).slice(0, 1);
    if (one.length) steps.push({ id: "dsa", title: practice.length ? "Solve 1 problem" : "Do one thing", note: one[0].title, ok: all(one), body: () => rows(one) });
  } else {
    if (contest.length) steps.push({ id: "con", title: contest[0].kind === "contest" ? "Give the contest" : "Take the test", note: `${contest[0].min} minutes`, ok: all(contest), body: () => rows(contest) });
    const videos = learn.length > 0 && learn.every((t) => /youtube\.com|youtu\.be/.test(t.url));
    if (learn.length) steps.push({ id: "lec", title: videos ? `Watch ${plural(learn.length, "lecture")}` : "Learn it first", note: learn.map((t) => t.title).join(", "), ok: all(learn), body: () => `${learn.map((t) => lectureRow(t, date)).join("")}<p class="mut" style="margin-top:12px">${videos ? "Pause before each solution and try it first. " : ""}Skip parts you already know.</p>` });
    else if (practice.length && state.profile.kind === "coding") steps.push({ id: "lec", title: "No lecture today", note: day.focus === "Revision" || day.focus === "Mixed" ? "Revision only. Go to the next step" : `Nothing new to watch on ${day.focus.toLowerCase()}. Go straight to the problems`, ok: true, skip: true, body: () => "" });

    const known = problems();
    const again = Object.keys(logOf(date).r || {}).map((id) => known.get(id)).filter(Boolean);
    const due = date !== now ? [] : Object.entries(state.reviews).filter(([, r]) => r.due <= date).sort((a, b) => a[1].due.localeCompare(b[1].due)).map(([id]) => known.get(id)).filter((p) => p && p.date !== date && !again.includes(p)).slice(0, 3);
    const open = practice.length || date !== now ? [] : [...known.values()].filter((p) => p.date < date && p.status !== "self" && !again.includes(p) && !due.includes(p)).slice(0, Math.max(0, 4 - again.length - due.length));
    const older = [...again, ...due, ...open];
    const olderOk = older.every((p) => redone(date, p.task.id));
    const olderRows = () => older.map((p) => taskRow(p.task, date, p.date)).join("");
    if (practice.length) steps.push({ id: "dsa", title: `${state.profile.kind === "coding" ? "Solve" : "Practise:"} ${plural(practice.length, state.profile.kind === "coding" ? "problem" : "exercise")}${older.length ? `, redo ${older.length}` : ""}`, note: practice.map((t) => t.title).join(", "), ok: all(practice) && olderOk, body: () => rows(practice) + olderRows() + (state.profile.kind === "coding" ? fold("moves", "Stuck on a new problem? Try these 5 moves", FIVE_MOVES) : "") });
    else if (contest.length || older.length) steps.push({ id: "dsa", title: older.length ? "Redo what beat you" : "Nothing to redo", note: older.map((p) => p.task.title).join(", ") || "Every problem so far is solved", ok: olderOk, body: olderRows });

    if (work.length) steps.push({ id: "ori", title: state.profile.kind === "other" ? "Explain what you learned" : "Learn from your own work", note: work.map((t) => state.lessons[t.id]?.title || t.title).join(", "), ok: all(work), body: () => work.map((t) => lessonPart(t, date)).join("") });
    steps.push({ id: "two", title: second.length ? (second[0].own ? "Your own tasks" : KIND[second[0].kind]) : "One more block", note: second.length ? second[0].title : "Nothing planned. Add your own if you want", ok: second.length ? all(second) : true, skip: !second.length, body: () => `${rows(second)}<form class="add nx" data-form="add-task"><div><label for="new-task">Add your own task</label><input id="new-task" data-draft="new-task" value="${typed("new-task", "")}" maxlength="200"></div><button>Add</button></form>` });
    if (apply.length) steps.push({ id: "app", title: "Apply", note: apply[0].title, ok: all(apply), body: () => `${rows(apply)}<p class="nx"><a href="#applied">Write it down in your table</a></p>` });
  }
  const finished = steps.filter((s) => s.ok).length;
  const log = logOf(date);
  steps.push({ id: "end", title: "Close the day", note: log.closed ? "Closed" : "One line, then Done", ok: Boolean(log.closed), body: () => `<label for="note">What did you miss today? One line is enough</label><textarea id="note" data-draft="note.${date}" rows="2" maxlength="2000">${typed(`note.${date}`, log.note)}</textarea><p class="mut" id="ns"></p>
    <p style="margin:18px 0 12px">${finished} of ${steps.length - 1} steps finished${log.min ? `, ${log.min} focused minutes` : ""}.</p>
    ${isRunning("review") ? `<p class="wait" role="status">${esc(aiName())} is reading your day. You can leave this page.</p>` : `<button id="done" data-act="done">${log.closed ? "Done again" : "Done"}</button><p class="mut" style="margin-top:12px">${meta.provider ? `Sends ${esc(aiName())} your ticks and your note, and brings back a review.` : "Saves your day and shows what to do next."}${meta.provider ? "" : ` <button class="quiet" data-act="paste" data-job="review" data-args="${esc(JSON.stringify({ date }))}">Get a review from Claude or ChatGPT</button>`}</p>`}
    ${log.review ? `<div class="fb"><small>${meta.providerName ? `${esc(meta.providerName)}'s review` : "Your review"}</small>${prose(log.review)}</div>` : log.summary ? `<div class="fb"><small>Your day</small>${prose(log.summary)}</div>` : ""}` });
  return steps;
}

function drawToday() {
  shown = clamp(shown);
  const { start, deadline } = state.profile;
  const day = state.plan.days[shown];
  const steps = path(shown);
  const first = steps.find((s) => !s.ok) || steps.at(-1);
  const open = openStep === "none" ? "" : steps.some((s) => s.id === openStep) ? openStep : first.id;
  const last = planned().at(-1);
  const slipped = planned().filter((d) => d < now && !active(d)).length;
  const callout = shown !== now ? "" : slipped > 1
    ? `<div class="note"><p>${plural(slipped, "planned day")} went by untouched. That happens. Move the plan forward and continue from today.</p><button data-act="shift">Move my plan forward</button></div>`
    : (!last || last <= addDays(now, 1)) && (last || now) < deadline ? `<div class="note"><p>Your planned days run out ${last > now ? "tomorrow" : last === now ? "tonight" : "here"}. The next ones are built from your real results.</p>${aiButton("week", {}, "Plan the next days")}</div>` : "";

  view.innerHTML = `<div class="dn"><button data-act="day" data-to="${addDays(shown, -1)}" aria-label="Previous day" ${shown <= start ? "disabled" : ""}>←</button><button data-act="day" data-to="${now}">Today</button><button data-act="day" data-to="${addDays(shown, 1)}" aria-label="Next day" ${shown >= deadline ? "disabled" : ""}>→</button>${day ? `<button id="min" data-act="busy" aria-pressed="${Boolean(logOf(shown).busy)}">Busy day</button>` : ""}</div>
    <h2>${shown === now ? "Today" : nice(shown, { weekday: "long" })}, ${long(shown)}</h2>
    <p class="lead">${esc(logOf(shown).busy ? "Busy day. One problem, then you are done." : day ? day.key : isStudyDay(shown) ? "Nothing is planned here yet." : "This is your day off. Rest is part of the plan.")}</p>
    ${callout}
    <div id="clock" hidden><span class="num" id="ct" role="timer"></span><span id="cl"></span><button data-act="stop-timer">Stop</button></div>
    <div id="steps">${steps.map((s, i) => { const on = s.id === open; const next = steps[i + 1]; return `<article class="step ${on ? "on" : ""} ${s.ok ? "ok" : ""}" id="p-${s.id}"><button class="sh" data-act="step" data-id="${s.id}" aria-expanded="${on}"><span class="num">${s.ok && !on ? "✓" : i + 1}</span><span><b>${esc(s.title)}</b><small>${esc(s.note)}</small></span><i>${s.skip ? "Skip" : s.ok ? "Done" : on ? "Now" : ""}</i></button>${on ? `<div class="sb">${s.body()}${next ? `<div class="nx"><button class="${s.ok ? "pri" : "quiet"}" data-act="go-step" data-id="${next.id}">${s.ok ? "Next step" : "Skip for now"}</button></div>` : ""}</div>` : ""}</article>`; }).join("")}</div>`;
  showClock();
}

/* ---------- Roadmap ---------- */
const TRAIL = "M205 288Q300 270 380 276T500 252T440 214T540 178T478 140T524 92L520 50";
const MOUNTAIN = `<svg viewBox="0 0 820 300" aria-hidden="true"><circle cx="655" cy="70" r="30" fill="#f4f4f1"/><path fill="#262624" d="M0 230L120 170L190 200L330 95L420 165L500 140L640 215L820 150V300H0z"/><path fill="#3a3a37" d="M150 300L330 170L400 185L520 48L580 112L620 100L780 300z"/><path fill="#555550" d="M520 48L580 112L620 100L780 300H560Q590 170 520 48z"/><path fill="#f4f4f1" d="M520 48L492 80L508 76L520 88L534 78L549 82L551 81z"/>
<path id="trail" d="${TRAIL}" fill="none" stroke="#a2a29e" stroke-width="3" stroke-linecap="round" stroke-dasharray="1 9"/><path id="walk" d="${TRAIL}" pathLength="100" fill="none" stroke="#ff5338" stroke-width="5" stroke-linecap="round" stroke-dasharray="0 100"/><path stroke="#f4f4f1" stroke-width="3" d="M520 50V18"/><path fill="#ff5338" d="M521 18l26 8-26 9z"/><g id="dots"></g><circle id="me" r="8" fill="#0a0a0a" stroke="#ff5338" stroke-width="5"/></svg>`;

/** Solved alone counts in full, with a hint 0.6, stuck 0.2. Longer blocks weigh more than a lecture. */
function growth() {
  const first = { coding: "DSA", web: "Lessons and exercises", other: "Study and practice" }[state.profile.kind];
  const groups = { dsa: [first, 0, 0, 0], work: [state.profile.kind === "other" ? "Explaining" : "Own work and development", 0, 0, 0], cs: ["CS and system design", 0, 0, 0], maths: ["Maths", 0, 0, 0], iv: [state.profile.kind === "other" ? "Tests and review" : "Contests and interviews", 0, 0, 0] };
  const group = { learn: "dsa", practice: "dsa", work: "work", build: "work", dev: "work", cs: "cs", design: "cs", maths: "maths" };
  const weight = { learn: 0.5, practice: 1, contest: 1, work: 1 };
  const known = problems();
  for (const { date, task } of everyTask()) {
    if (task.own || task.kind === "apply") continue;
    const g = groups[group[task.kind] || "iv"];
    const w = weight[task.kind] || 2;
    g[1] += w * (WEIGHT[task.kind === "practice" ? known.get(task.id).status : marked(date, task.id)] || 0);
    g[2] += w;
    if (date <= now) g[3] += w;
  }
  const list = Object.values(groups).filter((g) => g[2]);
  const sum = (i) => list.reduce((n, g) => n + g[i], 0);
  // An AI plans a week at a time, so the days it has not written yet still count towards the climb.
  const days = planned();
  let later = 0;
  for (let d = addDays(days.at(-1) || now, 1); d <= state.profile.deadline; d = addDays(d, 1)) if (isStudyDay(d)) later++;
  const total = sum(2) * (days.length ? (days.length + later) / days.length : 1) || 1;
  return { list, got: (sum(1) / total) * 100, due: (sum(3) / total) * 100, whole: !later };
}

function drawRoadmap() {
  const g = growth();
  const pct = (x) => (x < 10 ? x.toFixed(1).replace(/\.0$/, "") : Math.round(x));
  const { start, deadline } = state.profile;
  const known = [...problems().values()];
  const solved = known.filter((p) => p.status === "self" || p.status === "hint").length;
  let elapsed = 0;
  for (let d = start; d <= now && d <= deadline; d = addDays(d, 1)) if (d < now || active(d)) elapsed++;
  elapsed = Math.max(1, elapsed);
  const pace = solved / elapsed;
  const lastPlanned = planned().at(-1);
  const forecast = (m) => {
    if (!known.length) return "";
    const need = known.filter((p) => p.date < m.date).length - solved;
    if (!g.whole && m.date > addDays(lastPlanned, 1)) return "The days before this are planned week by week, from your real results.";
    if (need <= 0) return m.date <= now || solved ? "You are ready for this now." : "";
    if (elapsed < 3) return `${plural(need, "more problem")} to go.`;
    if (!pace) return `${plural(need, "problem")} to go, and none solved yet.`;
    const at = addDays(now, Math.ceil(need / pace));
    const late = daysApart(m.date, at);
    return `At your pace: ${long(at)}${late > 1 ? `, ${late} days late` : late < -1 ? `, ${-late} days early` : ", on time"}`;
  };
  const dayRow = (d) => {
    const { tasks, focus } = state.plan.days[d];
    const solve = tasks.filter((t) => t.kind === "practice");
    const other = tasks.filter((t) => !["practice", "apply", "contest", "test", "learn"].includes(t.kind));
    return `<button class="r ${active(d) ? "done" : ""}" data-act="day" data-to="${d}"><b>${nice(d, { day: "numeric" })} ${nice(d, { weekday: "short" })}</b><span>${esc(solve.length ? solve.map((t) => t.title).join(", ") : tasks.some((t) => t.kind === "contest") ? "Contest, then redo what beat you" : focus)}</span><span class="mut">${esc(other.map((t) => t.title).join(" · "))}</span></button>`;
  };
  view.innerHTML = `<h2>Where this goes</h2><p class="lead">You have covered ${pct(g.got)}% of the climb. The plan expects ${pct(g.due)}% by tonight.</p>
    <div class="mt">${MOUNTAIN}</div>
    <div>${state.plan.milestones.map((m) => `<div class="ml"><div class="num">${nice(m.date)}</div><b>${esc(m.title)}</b><p style="grid-column:-2/-1" class="mut">${esc(m.why)}</p><p class="pace">${esc(forecast(m))}</p></div>`).join("")}</div>
    ${known.length ? `<p class="mut" style="padding-top:16px">${elapsed < 3 ? "These are the plan's dates. After 3 days, each one also shows a date based on your real speed." : `Your speed: ${pace.toFixed(1)} problems solved a day. The dates are estimates from that, not promises.`}</p>` : ""}
    <h3 class="sec">Every day of the plan</h3><p class="mut" style="margin-top:8px">${esc(state.plan.summary)}</p>
    ${state.plan.phases.map((p) => { const days = planned().filter((d) => d >= p.from && d <= p.to); return `<div class="ph"><b>${esc(p.title)}</b><p class="mut" style="margin-bottom:8px">${esc([p.why, days.length ? "" : `${long(p.from)} to ${long(p.to)}. ${p.topics.join(", ")}`].filter(Boolean).join(" "))}</p>${days.map(dayRow).join("")}</div>`; }).join("")}
    ${lastPlanned < deadline && !g.whole ? `<div class="note" style="margin-top:26px"><p>Later days are planned a week at a time, from your real results.</p>${aiButton("week", {}, "Plan the next days", "")}</div>` : ""}`;

  const trail = $("trail");
  const length = trail.getTotalLength();
  const at = (share) => trail.getPointAtLength(length * Math.min(1, Math.max(0, share)));
  $("walk").setAttribute("stroke-dasharray", `${Math.min(100, g.got)} 100`);
  $("walk").style.opacity = g.got > 0.3 ? 1 : 0;
  const me = at(g.got / 100);
  $("me").setAttribute("cx", me.x);
  $("me").setAttribute("cy", me.y);
  $("dots").innerHTML = state.plan.milestones.filter((m) => m.date < deadline).map((m) => { const p = at(daysApart(start, m.date) / (daysApart(start, deadline) + 1)); return `<circle cx="${p.x}" cy="${p.y}" r="5" fill="#f4f4f1"/>`; }).join("");
}

/* ---------- Applied ---------- */
const APP_FIELDS = [["company", "Company", "text"], ["role", "Role", "text"], ["where", "Where", "text"], ["date", "Date", "date"], ["status", "Status", "status"], ["follow", "Follow up on", "date"], ["link", "Link", "url"], ["note", "Note", "text"]];
const IN_ROW = 5;

function appField([name, label, type], app, prefix, show) {
  const id = `${prefix}.${name}`;
  const value = drafts.has(id) ? drafts.get(id) : app[name] ?? "";
  const common = `id="${id}" name="${name}" data-draft="${id}"${show ? "" : ` aria-label="${label}"`}`;
  const control = type === "status"
    ? `<select ${common}>${meta.appStatuses.map((s) => `<option ${s === value ? "selected" : ""}>${s}</option>`).join("")}</select>`
    : `<input ${common} type="${type}" maxlength="500" value="${esc(value)}" ${type === "url" ? 'placeholder="https://"' : ""}>`;
  return show ? `<div class="${name === "note" ? "long" : ""}"><label for="${id}">${label}</label>${control}</div>` : control;
}

function drawApplied() {
  const all = [...state.apps].reverse();
  const rows = all.filter((a) => !filter || a.status === filter);
  const monday = addDays(now, -((dateOf(now).getDay() + 6) % 7));
  const waiting = all.filter((a) => a.follow && a.follow <= now && !["Offer", "Rejected"].includes(a.status));
  const start = state.plan.milestones.find((m) => m.title === "Start applying");
  view.innerHTML = `<h2>Applied</h2><p class="lead">${plural(all.filter((a) => a.date >= monday && a.date <= now).length, "application")} this week, ${all.length} in total.${start && start.date > now ? ` The plan starts on ${long(start.date)}. A great fit can go earlier.` : ""}</p>
    ${waiting.length ? `<div class="note"><p>Time to follow up: ${waiting.map((a) => esc(a.company)).join(", ")}.</p></div>` : ""}
    <h3>Your applications</h3>
    ${all.length > 1 ? `<div class="b" style="margin-top:14px"><button data-act="filter" data-status="" aria-pressed="${!filter}">All</button>${meta.appStatuses.filter((s) => all.some((a) => a.status === s)).map((s) => `<button data-act="filter" data-status="${s}" aria-pressed="${filter === s}">${s} ${all.filter((a) => a.status === s).length}</button>`).join("")}</div>` : ""}
    ${rows.length ? `<table class="sheet"><thead><tr>${APP_FIELDS.slice(0, IN_ROW).map((f) => `<th scope="col">${f[1]}</th>`).join("")}<td></td></tr></thead><tbody>${rows.map((a) => {
      const open = opened.has(`app.${a.id}`);
      return `<tr data-app="${esc(a.id)}">${APP_FIELDS.slice(0, IN_ROW).map((f) => `<td ${["where"].includes(f[0]) ? "data-wide" : ""}>${appField(f, a, `app.${a.id}`)}</td>`).join("")}<td><button class="quiet" data-act="more" data-id="${esc(a.id)}" aria-expanded="${open}">${open ? "Less" : "More"}</button></td></tr>
      ${open ? `<tr class="more" data-app="${esc(a.id)}"><td colspan="${IN_ROW + 1}"><div class="add">${APP_FIELDS.slice(IN_ROW).map((f) => appField(f, a, `app.${a.id}`, true)).join("")}</div><div class="b" style="margin-top:12px">${a.link ? `<a class="button" href="${esc(a.link)}" target="_blank" rel="noopener">Open the job page</a>` : ""}<button class="quiet" data-act="remove-app" data-id="${esc(a.id)}">Remove</button></div></td></tr>` : ""}`;
    }).join("")}</tbody></table><p class="mut" style="margin-top:12px">Change any cell. It saves by itself. <button class="quiet" data-act="csv">Download as a spreadsheet</button></p>` : `<p class="t">None yet.</p>`}
    <h3 class="sec">Add one</h3><form class="add" data-form="add-app" data-app="" style="margin-top:14px">${["company", "role", "where", "link", "status", "date"].map((n) => appField(APP_FIELDS.find((f) => f[0] === n), { status: "Applied", date: now }, "app.new", true)).join("")}<button class="pri">Add</button></form>`;
}

const clearRow = (id) => { for (const [name] of APP_FIELDS) drafts.delete(`app.${id || "new"}.${name}`); };
async function saveRow(id) {
  const old = state.apps.find((a) => a.id === id) || {};
  const app = { ...old, id };
  for (const el of view.querySelectorAll(`[data-app="${CSS.escape(id)}"] [name]`)) app[el.name] = el.value;
  if (app.link && !/^https:\/\/\S+\.\S+/.test(app.link)) return say("Start the link with https://");
  if (!app.company.trim()) return say("Write the company name.");
  if (await op("saveApp", { app })) { clearRow(id); draw(); }
}

function downloadCsv() {
  // A leading quote stops spreadsheets from running a cell that starts like a formula.
  const cell = (v) => `"${String(v ?? "").replace(/^([=+\-@\t\r])/, "'$1").replace(/"/g, '""')}"`;
  const rows = [APP_FIELDS.map((f) => f[1]), ...state.apps.map((a) => APP_FIELDS.map((f) => a[f[0]]))];
  const url = URL.createObjectURL(new Blob([`\ufeff${rows.map((r) => r.map(cell).join(",")).join("\r\n")}`], { type: "text/csv" }));
  Object.assign(document.createElement("a"), { href: url, download: "applications.csv" }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ---------- Read ---------- */
let news = null;
let newsFor = "";
let allNews = false;
const LEVELS = ["starting out", "knows the basics", "wants the hard parts"];

async function loadNews() {
  const key = `${now}|${state.profile.kind}|${state.profile.stage}|${state.profile.reading}|${(meta.feeds || []).join()}`;
  if (newsFor === key) return;
  newsFor = key;
  try { news = await api(`/api/news?day=${now}`); } catch (error) { newsFor = ""; say(error.message); return; }
  if (current() === "read" && !setup) draw();
}

function drawRead() {
  loadNews();
  const item = (x) => `<div class="f"><small>${esc(x.kind)}, ${esc(x.from)}</small>${outside(x.u, x.t)}<p>${esc(x.why)}</p><button class="quiet" style="margin:6px 0 0 -16px" data-act="ask" data-about="${esc(x.why)}" data-text="${esc(x.t)}">Explain at my level</button></div>`;
  const days = Object.keys(news?.days || {}).filter((d) => d <= now && news.days[d].length).sort().reverse();
  const level = news?.level ?? 0;
  view.innerHTML = `<h2>Worth reading</h2><p class="lead">A few links each day. Read one after your work, not before.</p>
    ${!news ? `<p class="wait" role="status">Looking for today's links</p>` : `
    ${news.update ? `<div class="note"><p>Version ${esc(news.update)} of Switchback is out. On the computer that runs it, stop the app, run <code>git pull</code>, and start it again. Your data stays.</p></div>` : ""}
    ${news.failed ? `<p class="mut" style="padding-bottom:14px">No news site could be reached. Check your internet, then open this tab again.</p>` : ""}
    ${(allNews ? days : days.slice(0, 1)).map((d) => `<p class="mut" style="padding:14px 0">${d === now ? "Today" : long(d)}</p>${news.days[d].map(item).join("")}`).join("")}
    ${news.classics.length && (allNews || !days.length) ? `<p class="mut" style="padding:14px 0">Good on any day</p>${news.classics.map(item).join("")}` : ""}
    ${!days.length && !news.classics.length && !news.failed ? `<p>Nothing new today.</p>` : ""}
    ${days.length > 1 || (days.length && news.classics.length) ? `<button data-act="older">${allNews ? "Show only the newest" : "Show older links"}</button>` : ""}
    <div class="note" style="margin-top:36px"><p>Chosen for someone who ${level ? LEVELS[level] : `is ${LEVELS[0]}`}, with your current topics first.</p><div class="b"><button data-act="reading" data-step="-1" ${level === 0 ? "disabled" : ""}>Too hard</button><button data-act="reading" data-step="1" ${level === 2 ? "disabled" : ""}>Too easy</button></div></div>
    <p class="mut">${meta.local ? `Add your own sites in <a href="#settings">Settings</a>.` : "Your own sites can be added in Settings on your computer."}</p>`}`;
}

/* ---------- Progress ---------- */
function drawProgress() {
  const known = [...problems().values()];
  const count = (...s) => known.filter((p) => s.includes(p.status)).length;
  const { start, deadline } = state.profile;
  let worked = 0;
  let study = 0;
  for (let d = start; d <= now && d <= deadline; d = addDays(d, 1)) { if (active(d)) worked++; if (active(d) || isStudyDay(d)) study++; }
  const topics = new Map();
  for (const p of known) { const name = p.task.topic || state.plan.days[p.date].focus; topics.set(name, [...(topics.get(name) || []), p]); }

  const at = dateOf(clamp(shown));
  const [y, m] = [at.getFullYear(), at.getMonth()];
  const from = start.slice(0, 7) === isoOf(at).slice(0, 7) ? Math.max(1, dateOf(start).getDate() - dateOf(start).getDay()) : 1;
  let month = `<b>${at.toLocaleDateString("en-GB", { month: "long" })}</b><div class="g">${WEEKDAYS.map((w) => `<span>${w[0]}</span>`).join("")}${"<i></i>".repeat(new Date(y, m, from).getDay())}`;
  for (let k = from; k <= new Date(y, m + 1, 0).getDate(); k++) {
    const d = isoOf(new Date(y, m, k));
    month += `<button data-act="day" data-to="${d}" class="${d < start || d > deadline ? "off" : ""} ${active(d) ? "done" : ""} ${d === now ? "now" : ""}" aria-label="${long(d)}${active(d) ? ", done" : ""}">${k}</button>`;
  }
  const n = streak();
  const notes = Object.keys(state.log).filter((d) => state.log[d].note).sort().reverse();
  const keys = planned().filter((d) => d <= now && state.plan.days[d].key).reverse();
  view.innerHTML = `<h2>Where you stand</h2><p class="lead">Built only from what you mark. If you used a hint, say so.</p>
    <div class="kp">${[[count("self"), "solved alone"], [count("hint", "stuck"), "to redo"], [`${worked}/${study}`, "days worked"], [state.apps.length, state.apps.length === 1 ? "application" : "applications"]].map((x) => `<div><div class="num">${x[0]}</div>${x[1]}</div>`).join("")}</div>
    <h3>${n ? `${n}-day streak` : "Start your streak today"}</h3><p class="mut">Missing one day is fine. Never miss two in a row.</p>
    <div style="margin-top:14px">${month}</div></div>
    <h3>Growth</h3>${growth().list.map((g) => { const share = (g[1] / g[2]) * 100; return `<div class="tr"><div><span>${esc(g[0])}</span><span>${Math.round(share)}%</span></div><div class="bar"><i class="i1" style="width:${share}%"></i></div></div>`; }).join("")}
    ${topics.size ? `<h3 class="sec">By topic</h3><p class="mut" style="margin-bottom:10px">White: solved alone. Grey: with a hint. Red: stuck.</p>${[...topics].map(([name, list]) => { const c = (s) => list.filter((p) => p.status === s).length; const [a, h, x] = [c("self"), c("hint"), c("stuck")]; const w = (v) => (v / list.length) * 100; return `<div class="tp"><b>${esc(name)}</b><div class="bar"><i class="i1" style="width:${w(a)}%"></i><i class="i2" style="width:${w(h)}%"></i><i class="i3" style="width:${w(x)}%"></i></div><span class="mut">${a + h + x ? `${a} alone, ${h} hint, ${x} stuck` : `${list.length} to go`}</span></div>`; }).join("")}` : ""}
    <h3 class="sec">Remember these</h3>${keys.map((d) => `<div class="t"><small>${long(d)}</small><p>${esc(state.plan.days[d].key)}</p></div>`).join("") || `<p class="t">One idea from each day collects here.</p>`}
    <h3 class="sec">What you missed</h3>${notes.map((d) => `<div class="t"><small>${long(d)}</small><p>${esc(state.log[d].note)}</p></div>`).join("") || `<p class="t">Your daily one-liners collect here.</p>`}`;
}

/* ---------- Settings ---------- */
const shellQuote = (s) => (/[^\w./:\\-]/.test(s) ? `"${s}"` : s);

function connectForm() {
  const chosen = drafts.get("provider") || meta.provider || "claude";
  const p = meta.providers.find((x) => x.id === chosen);
  return `<form class="stack" data-form="connect" style="margin-top:16px">
    <div class="b">${meta.providers.map((x) => `<button type="button" data-act="provider" data-id="${x.id}" aria-pressed="${x.id === chosen}">${x.name}</button>`).join("")}</div>
    <div><label for="key">${p.name} API key</label><input id="key" type="password" autocomplete="off" data-draft="key" value="${typed("key", "")}" placeholder="${p.hasKey ? "Saved. Paste a new one to replace it" : "Paste your key"}"><p class="mut" style="margin-top:6px"><a href="${p.keysPage}" target="_blank" rel="noopener">Get a ${p.name} key</a>. It is billed for what you use, separately from a ${p.name} subscription.${p.fromEnv ? " A key from your system settings is in use." : ""}</p></div>
    <div><label for="model">Model</label><input id="model" list="models" data-draft="model.${p.id}" value="${typed(`model.${p.id}`, p.model)}"><datalist id="models">${models.map((m) => `<option value="${esc(m)}">`).join("")}</datalist></div>
    <div class="b"><button class="pri">${meta.provider === chosen ? "Save" : `Connect ${p.name}`}</button>${p.hasKey && !p.fromEnv ? `<button type="button" class="quiet" data-act="forget-key" data-id="${p.id}">Remove the saved key</button>` : ""}</div>
  </form>`;
}

function ownAssistant() {
  const command = meta.command.map(shellQuote).join(" ");
  const config = JSON.stringify({ mcpServers: { switchback: { command: meta.command[0], args: meta.command.slice(1) } } }, null, 2);
  return `<p class="mut">Your assistant writes the roadmap and lessons, and they appear here. This uses your normal plan, with its normal limits.</p>
    ${fold("own.claude", "Claude Code", `<div class="stack"><p>Run this once in a terminal. Then open Claude Code and say "make my Switchback roadmap".</p><pre>claude mcp add --scope user --transport stdio switchback -- ${esc(command)}</pre></div>`)}
    ${fold("own.codex", "ChatGPT desktop app or Codex", `<div class="stack"><p>Run this once in a terminal with Codex installed. The ChatGPT desktop app shares the same setup.</p><pre>codex mcp add switchback -- ${esc(command)}</pre></div>`)}
    ${fold("own.desktop", "Claude Desktop", `<div class="stack"><p>In Claude Desktop, open Settings, Developer, Edit Config. Add this and restart Claude Desktop.</p><pre>${esc(config)}</pre></div>`)}`;
}

function drawSettings() {
  const ai = meta.local ? `
    <section class="set"><h3>Your AI</h3><p>${meta.provider ? `Connected to ${meta.providerName}.` : "Not connected. Every AI button still works by copy and paste."}</p>
      <h4>Use an API key</h4>${connectForm()}
      <h4>Use the subscription you already pay for</h4>${ownAssistant()}</section>
    <section class="set"><h3>On your phone</h3>${meta.phone.on ? `<p>Connect your phone to the same Wi-Fi and open:</p><p style="font-size:24px;font-weight:800;margin:10px 0;overflow-wrap:anywhere">${esc(meta.phone.url)}</p><p>Then enter this code: <b style="font-size:24px;letter-spacing:.08em">${esc(meta.phone.code)}</b></p><p class="mut" style="margin:10px 0 16px">Add the page to your home screen to open it like an app. It works while this computer is on and Switchback is running. Use it only on a Wi-Fi network you trust.</p><button data-act="phone" data-on="">Turn off and sign out phones</button>` : `<p style="margin-bottom:14px">${meta.phone.available ? "Open the same plan on your phone over your Wi-Fi." : "Connect this computer to Wi-Fi first, then restart Switchback."}</p><button data-act="phone" data-on="1" ${meta.phone.available ? "" : "disabled"}>Turn on phone access</button>`}</section>`
    : `<section class="set"><h3>Your AI and phone access</h3><p>${meta.provider ? `Connected to ${meta.providerName}. ` : ""}For your safety, change these on the computer that runs Switchback.</p></section>`;
  view.innerHTML = `<h2 style="margin-bottom:26px">Settings</h2>${ai}
    <section class="set"><h3>Daily reminder</h3><p style="margin-bottom:14px">Add your study days and milestones to your phone or computer calendar. It rings at ${esc(state.profile.remind)}.</p><a class="button" href="/api/calendar" download>Download the calendar file</a></section>
    ${meta.local ? `<section class="set"><h3>Your own reading</h3><p>Paste the RSS links of sites you like, one on each line. Two new articles from each appear first on the Read tab.</p><form class="stack" data-form="feeds" style="margin-top:14px"><textarea id="feeds" aria-label="RSS links" rows="3" data-draft="feeds" placeholder="https://">${typed("feeds", meta.feeds.join("\n"))}</textarea><div><button>Save</button></div></form></section>` : ""}
    <section class="set"><h3>Your answers</h3><p style="margin-bottom:14px">${esc(state.profile.goal)}, by ${nice(state.profile.deadline, { day: "numeric", month: "long", year: "numeric" })}.</p><button data-act="edit-answers">Change my answers</button></section>
    <section class="set"><h3>Your data</h3><p style="margin-bottom:14px">Everything stays in ${meta.local ? `<code>${esc(meta.dataDir)}</code>` : "a folder on your computer"}. Only what you ask the AI about is sent to it. The Read tab and the font load from public websites, and nothing about you is sent there.</p>
      <div class="b"><a class="button" href="/api/backup" download>Download a backup</a><label class="button" style="margin:0">Restore a backup<input type="file" id="restore" accept="application/json,.json" hidden></label><button class="quiet" data-act="start-over">Start over</button></div>${meta.local ? `<p class="mut" style="margin-top:14px">Version ${esc(meta.version)}. To update, stop the app, run <code>git pull</code> in its folder, and start it again.</p>` : ""}</section>`;
}

/* ---------- the questions ---------- */
const BLANK = { goal: "", kind: "coding", topics: "", deadline: "", hours: 2, daysOff: [], stage: "zero", code: "C++", jobs: true, level: "", known: "", weak: "", work: "", style: "steady", language: "English", remind: "19:00", name: "" };
const field = (name, label, hint = "", rows = 0) => `<div><label for="q-${name}">${label}</label>${rows ? `<textarea id="q-${name}" data-setup="${name}" rows="${rows}">${esc(setup.form[name])}</textarea>` : `<input id="q-${name}" data-setup="${name}" value="${esc(setup.form[name])}">`}${hint ? `<p class="mut" style="margin-top:6px">${hint}</p>` : ""}</div>`;
const pick = (name, value, label, extra = "") => `<button type="button" class="${extra ? "choice" : ""}" data-act="pick" data-name="${name}" data-value="${esc(value)}" aria-pressed="${String(setup.form[name]) === String(value)}">${label}${extra ? `<span>${extra}</span>` : ""}</button>`;

const QUESTIONS = [
  { title: "What do you want to reach?", body: () => `${field("goal", "Your goal, in one line", "For example: get a backend job, or pass my statistics exam.")}
      <div><p class="label">What kind of goal is it?</p><div class="stack" style="gap:10px">${pick("kind", "coding", "Coding interviews", "Data structures, algorithms, contests")}${pick("kind", "web", "Web development", "Build and ship real sites and apps")}${pick("kind", "other", "Something else", "An exam, a language, any subject")}</div></div>
      ${setup.form.kind === "other" ? field("topics", "Topics to cover, separated by commas", "Leave it empty if you want an AI to choose them.", 3) : ""}`,
    check: () => (setup.form.goal.trim() ? "" : "Write your goal first.") },
  { title: "By when?", body: () => `<div class="b">${[[30, "1 month"], [60, "2 months"], [90, "3 months"], [180, "6 months"]].map(([n, label]) => pick("deadline", addDays(now, n), label)).join("")}</div>
      <div><label for="q-deadline">Or choose a date</label><input type="date" id="q-deadline" data-setup="deadline" min="${addDays(now, 1)}" value="${esc(setup.form.deadline)}"></div>`,
    check: () => (setup.form.deadline > now ? "" : "Choose a date after today.") },
  { title: "How much time do you really have?", body: () => `<div><p class="label">Hours on a normal day</p><div class="b">${[0.5, 1, 2, 3, 4, 6].map((n) => pick("hours", n, n === 0.5 ? "½" : n)).join("")}</div><p class="mut" style="margin-top:8px">Choose what you can keep on a bad week, not your best day.</p></div>
      <div><p class="label">Days off every week</p><div class="b">${WEEKDAYS.map((w, i) => `<button type="button" data-act="day-off" data-value="${i}" aria-pressed="${setup.form.daysOff.includes(i)}">${w}</button>`).join("")}</div></div>`,
    check: () => (setup.form.daysOff.length < 7 ? "" : "Keep at least one study day.") },
  { title: "Where do you stand today?", body: () => `<div class="stack" style="gap:10px;margin:0">${pick("stage", "zero", "Starting from the beginning", "New to it, or I forgot most of it")}${pick("stage", "some", "I know the basics", "Easy ones are fine, medium ones are not")}${pick("stage", "strong", "I am comfortable", "Give me the hard parts")}</div>
      ${setup.form.kind === "coding" ? `<div><p class="label">Which language do you solve in?</p><div class="b">${["C++", "Java", "Python", "JavaScript"].map((l) => pick("code", l, l)).join("")}</div></div>` : ""}
      ${field("level", "Describe your level honestly", "What you have done, what you forgot, how long ago.", 3)}${field("known", "Topics you already know well", "Separate them with commas.")}${field("weak", "What do you struggle with?", "", 2)}`, check: () => "" },
  { title: "What are you already working on?", body: () => `<div><p class="label">Are you applying for jobs?</p><div class="b">${pick("jobs", true, "Yes")}${pick("jobs", false, "No")}</div></div>${field("work", "Your job, projects or course work", "Your roadmap can turn real work into lessons. Leave out anything confidential. You can skip this.", 4)}`, check: () => "" },
  { title: "How should it treat you?", body: () => `<div class="stack" style="gap:10px">${pick("style", "gentle", "Gentle", "Easy to restart after a bad day")}${pick("style", "steady", "Steady", "A clear plan with room for life")}${pick("style", "strict", "Strict", "Demanding, and honest when you slip")}</div>${field("language", "Language for your lessons and reviews")}<div><label for="q-remind">Remind me at</label><input type="time" id="q-remind" data-setup="remind" value="${esc(setup.form.remind)}"></div>`, check: () => "" },
];

function drawSetup() {
  const mark = `<div class="brand">Switchback</div><div class="marks" role="img" aria-label="Step ${setup.step + 1} of ${QUESTIONS.length + 1}"><i style="width:${((setup.step + 1) / (QUESTIONS.length + 1)) * 100}%"></i></div>`;
  if (setup.step < QUESTIONS.length) {
    const q = QUESTIONS[setup.step];
    view.innerHTML = `<form class="ask" data-form="question" novalidate>${mark}<h2>${q.title}</h2><div class="stack">${q.body()}</div><p class="error" id="q-error" role="alert"></p><div class="b"><button class="pri">Next</button>${setup.step ? `<button type="button" class="quiet" data-act="back">Back</button>` : ""}${state.profile && state.plan ? `<button type="button" class="quiet" data-act="cancel-setup">Cancel</button>` : ""}</div></form>`;
    return;
  }
  const busy = isRunning("roadmap");
  view.innerHTML = `<div class="ask">${mark}<h2>${busy ? "Your roadmap is being written" : "Who should write your roadmap?"}</h2>${state.plan ? `<p class="lead">A new roadmap replaces the current one and clears its progress. Your applications stay.</p>` : ""}<div class="stack">
    ${busy ? `<p class="wait" role="status">${esc(meta.providerName)} is planning it. This can take a few minutes.</p>` : `
    ${meta.provider ? `<button class="choice pri" data-act="make" data-how="ai">${esc(meta.providerName)}, now<span>Uses the account you connected</span></button>` : ""}
    <button class="choice" data-act="make" data-how="starter">No AI needed, build it now<span>A full day-by-day roadmap, fitted to your answers</span></button>
    <button class="choice" data-act="make" data-how="paste">Claude or ChatGPT, by copy and paste<span>Works with any account, free ones too</span></button>
    ${!meta.provider && meta.local ? fold("connect", "Connect an API key, so it is one tap from now on", connectForm()) : ""}
    ${meta.local ? fold("own", "Let Claude Code, Claude Desktop or the ChatGPT app write it", ownAssistant()) : ""}`}
  </div>${busy ? "" : `<div class="b"><button class="quiet" data-act="back">Back</button>${state.plan ? `<button class="quiet" data-act="cancel-setup">Keep my current roadmap</button>` : ""}</div>`}</div>`;
}
const planMark = () => (state.plan ? `${state.plan.title}|${planned().length}|${Object.values(state.plan.days)[0]?.tasks[0]?.id}` : "");
const keepSetup = () => memory.set("setup", setup);
function endSetup() { setup = null; keepSetup(); shown = now; openStep = null; location.hash = "today"; draw(); scrollTo(0, 0); }

/* ---------- pairing a phone ---------- */
function drawPair() {
  $("top").hidden = true;
  $("open").hidden = true;
  view.innerHTML = `<form class="ask" data-form="pair"><div class="brand">Switchback</div><h2>Enter the code</h2><p class="lead">It is in Settings, under "On your phone", on the computer that runs Switchback.</p><div class="stack"><input id="code" aria-label="Code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" required style="font-size:28px;letter-spacing:.15em"></div><p class="error" id="q-error" role="alert"></p><button class="pri">Open my plan</button></form>`;
}

/* ---------- the Ask panel ---------- */
let asked = "";
let chatOpen = false;
function drawChat() {
  const title = `Ask ${aiName()}`;
  $("open").textContent = title;
  $("open").hidden = Boolean(setup) || chatOpen;
  $("chat").hidden = Boolean(setup) || !chatOpen;
  if ($("chat").hidden) return;
  const pending = isRunning("chat");
  $("chat-title").textContent = title;
  $("chat-note").innerHTML = meta.provider ? "It sees your goal and today's tasks. It cannot change your plan." : meta.local ? `No account is connected, so you copy the question into Claude or ChatGPT and paste the answer back. <a href="#settings">Connect one</a>.` : "No account is connected, so you copy the question into Claude or ChatGPT and paste the answer back.";
  const log = $("log");
  const html = (state.chat.map((m) => (m.who === "me" ? `<div class="m u">${esc(m.text)}</div>` : `<div class="m read">${prose(m.text)}</div>`)).join("") || (pending || asked ? "" : `<p class="mut">Ask about a concept, get a hint, or paste code with a bug.</p>`))
    + (pending ? `${asked ? `<div class="m u">${esc(asked)}</div>` : ""}<div class="m">Thinking…</div>` : "");
  if (log.dataset.html !== html) { log.innerHTML = html; log.dataset.html = html; log.scrollTop = log.scrollHeight; }
  $("cs").disabled = pending;
}
function openChat(text = "") {
  chatOpen = true;
  if (text && !$("ci").value.trim()) $("ci").value = text;
  drawChat();
  $("log").scrollTop = $("log").scrollHeight;
  $("ci").focus();
}
function closeChat() { chatOpen = false; drawChat(); }

/* ---------- drawing ---------- */
const VIEWS = { today: drawToday, roadmap: drawRoadmap, applied: drawApplied, read: drawRead, progress: drawProgress, settings: drawSettings };
const current = () => (Object.hasOwn(VIEWS, location.hash.slice(1)) ? location.hash.slice(1) : "today");

function draw() {
  if (!state) return;
  const focus = document.activeElement?.id;
  const at = view.contains(document.activeElement) && "selectionStart" in document.activeElement ? [document.activeElement.selectionStart, document.activeElement.selectionEnd] : null;
  if (!setup && (!state.profile || !state.plan)) setup = { step: state.profile ? QUESTIONS.length : 0, before: planMark(), form: { ...BLANK, deadline: addDays(now, 60), ...state.profile } };
  $("top").hidden = Boolean(setup);
  if (setup) drawSetup();
  else {
    $("plan-name").textContent = planName();
    VIEWS[current()]();
    for (const a of document.querySelectorAll("nav a")) a.hash === `#${current()}` ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current");
  }
  if (focus && view.querySelector(`#${CSS.escape(focus)}`)) {
    const el = $(focus);
    el.focus({ preventScroll: true });
    if (at?.[0] != null) try { el.setSelectionRange(...at); } catch { /* date and number fields have no caret */ }
  }
  drawChat();
}

async function refresh(force) {
  const before = state && JSON.stringify([state.rev, meta]);
  try {
    await api("/api/state");
  } catch (error) {
    if (error.status === 401) drawPair();
    else say(error.message);
    return;
  }
  // A roadmap can also arrive from the person's own assistant while the questions are open.
  if (setup && state.plan && planMark() !== setup.before) return endSetup();
  if (force || before !== JSON.stringify([state.rev, meta])) draw();
}

/* ---------- saving text while it is typed ---------- */
const saving = new Map();
function saveSoon(key, save) {
  clearTimeout(saving.get(key)?.timer);
  const go = async () => { saving.delete(key); await save(); };
  saving.set(key, { timer: setTimeout(go, 900), go });
}
const saveNow = () => Promise.all([...saving.values()].map((s) => { clearTimeout(s.timer); return s.go(); }));

/** Sends text without redrawing, so typing is never interrupted. */
async function quietly(name, args, keys) {
  const sent = keys.map((k) => drafts.get(k));
  try {
    await api("/api/op", { op: name, args });
    keys.forEach((k, i) => { if (drafts.get(k) === sent[i]) drafts.delete(k); });
  } catch (error) { say(`Not saved. ${error.message}`); }
}

document.addEventListener("input", (e) => {
  const el = e.target;
  if (el.dataset.setup) { setup.form[el.dataset.setup] = el.value; keepSetup(); return; }
  if (!el.dataset.draft) return;
  drafts.set(el.dataset.draft, el.value);
  const after = el.parentElement.querySelector("[data-after]");
  if (after) after.hidden = !el.value.trim();
  if (el.id === "note") {
    const date = shown;
    saveSoon(`note.${date}`, () => quietly("note", { date, note: drafts.get(`note.${date}`) }, [`note.${date}`]));
  } else if (el.dataset.lesson) {
    const id = el.dataset.lesson;
    const lesson = state.lessons[id];
    saveSoon(`lesson.${id}`, () => {
      const key = (k) => `lesson.${id}.${k}`;
      const value = (k, saved) => (drafts.has(key(k)) ? drafts.get(key(k)) : saved);
      return quietly("answers", { id, notes: value("n", lesson.mine), answers: lesson.questions.map((q, i) => value(i, q.mine)) }, ["n", ...lesson.questions.keys()].map(key).filter((k) => drafts.has(k)));
    });
  }
});

document.addEventListener("change", async (e) => {
  const row = e.target.closest?.("tr[data-app]");
  if (row) return saveRow(row.dataset.app);
  if (e.target.id === "restore" && e.target.files[0]) {
    if (!sure(e.target.parentElement, "Restoring replaces everything here. Choose the file again to confirm.")) { e.target.value = ""; return; }
    let backup;
    try { backup = JSON.parse(await e.target.files[0].text()); } catch { return say("That file is not a Switchback backup."); }
    if (await op("restore", { backup })) { drafts.clear(); say("Your backup is restored."); }
  }
});
document.addEventListener("toggle", (e) => { const key = e.target.dataset?.fold; if (key) e.target.open ? opened.add(key) : opened.delete(key); }, true);

/** Asks once more before something that cannot be undone. */
const confirming = new Set();
function sure(el, message) {
  const key = el.dataset.act + (el.dataset.id || el.dataset.how || "");
  if (confirming.has(key)) { confirming.delete(key); return true; }
  confirming.add(key);
  setTimeout(() => confirming.delete(key), 8000);
  say(message);
  return false;
}

/* ---------- focus timer ---------- */
let timer = memory.get("timer", null);
function showClock() {
  const clock = $("clock");
  if (!clock) return;
  clock.hidden = !timer;
  if (!timer) return;
  const left = Math.max(0, Math.round((timer.end - Date.now()) / 1000));
  $("ct").textContent = `${Math.floor(left / 60)}:${pad(left % 60)}`;
  $("cl").textContent = left ? timer.name : "Time is up. Take one hint, then 10 more minutes.";
}
function tick() {
  showClock();
  const left = timer && Math.max(0, Math.round((timer.end - Date.now()) / 1000));
  document.title = `${timer ? (left ? `${Math.floor(left / 60)}:${pad(left % 60)} · ` : "Time is up · ") : ""}${state?.plan && !setup ? planName() : "Switchback"}`;
  const today = todayIso();
  if (today !== now) { const follow = shown === now; now = today; if (follow) shown = now; draw(); }
}
async function stopTimer() {
  const minutes = Math.round((Math.min(Date.now(), timer.end) - timer.start) / 60_000);
  const date = timer.date;
  timer = null;
  memory.set("timer", null);
  tick();
  if (minutes) await op("minutes", { date, min: minutes });
}

/** A finished step lets the next one open. */
function moveOn() {
  if (openStep && path(shown).find((s) => s.id === openStep)?.ok) { openStep = null; draw(); }
}

/* ---------- clicks and forms ---------- */
const ACTIONS = {
  ai: (d) => startAiFrom(d.job, JSON.parse(d.args)),
  async paste(d) { await saveNow(); return openPaste(d.job, JSON.parse(d.args)); },
  copy: (d, el) => copyText($("paste-prompt"), el),
  "close-paste": () => $("paste").close(),
  async "save-paste"(d) {
    const args = JSON.parse(d.args);
    try { await api("/api/reply", { job: d.job, args, reply: $("paste-reply").value }); } catch (error) { $("paste-error").textContent = error.message; return; }
    const done = pasteDone;
    pasteDone = null;
    $("paste").close();
    if (d.job === "lesson") opened.add(`lesson.${args.id}`);
    draw();
    done?.(true);
  },
  async day(d) { await saveNow(); shown = d.to; openStep = null; if (current() !== "today") location.hash = "today"; else { draw(); scrollTo(0, 0); } },
  step(d, el) { openStep = el.getAttribute("aria-expanded") === "true" ? "none" : d.id; draw(); },
  "go-step"(d) { openStep = d.id; draw(); $(`p-${d.id}`)?.scrollIntoView({ block: "start" }); },
  async mark(d) { await saveNow(); if (await op("mark", { id: d.id, status: d.status, date: now })) moveOn(); },
  async redo(d) { if (await op("redo", { id: d.id, status: d.status, date: shown })) moveOn(); },
  ask: (d) => openChat(d.about !== undefined ? `Explain this article idea at my level: "${d.text}". ${d.about}` : `I don't understand "${d.text}". Explain it from the basics.`),
  reading: (d) => op("reading", { step: Number(d.step) }),
  older() { allNews = !allNews; draw(); },
  "stop-timer": stopTimer,
  busy: () => { openStep = null; return op("busy", { date: shown, busy: !logOf(shown).busy }); },
  shift: () => op("shift"),
  timer(d) { timer = { start: Date.now(), end: Date.now() + 30 * 60_000, name: d.name, date: now }; memory.set("timer", timer); tick(); },
  "remove-task": (d, el) => sure(el, "Press Remove again to delete this task.") && op("removeTask", { id: d.id }),
  async done() {
    await saveNow();
    openStep = "end";
    const date = shown;
    if ((await op("close", { date })) && meta.provider) await startAi("review", { date });
  },
  filter(d) { filter = d.status; draw(); },
  csv: downloadCsv,
  more(d) { const key = `app.${d.id}`; opened.has(key) ? opened.delete(key) : opened.add(key); draw(); },
  "remove-app": (d, el) => sure(el, "Press Remove again to delete this row.") && op("removeApp", { id: d.id }),
  provider(d) { drafts.set("provider", d.id); drafts.delete("key"); models = []; draw(); },
  "forget-key": (d) => run(() => api("/api/forget-key", { provider: d.id })),
  phone: (d) => run(() => api("/api/phone", { on: Boolean(d.on) })),
  "edit-answers"() { setup = { step: 0, before: planMark(), form: { ...BLANK, ...state.profile } }; draw(); scrollTo(0, 0); },
  async "start-over"(d, el) { if (sure(el, "This deletes your roadmap and progress. Your applications stay. Press Start over again to confirm.") && (await op("startOver"))) { drafts.clear(); setup = null; draw(); scrollTo(0, 0); } },
  pick(d) { setup.form[d.name] = d.value; keepSetup(); draw(); },
  "day-off"(d) { const n = Number(d.value); const off = setup.form.daysOff; setup.form.daysOff = off.includes(n) ? off.filter((x) => x !== n) : [...off, n]; keepSetup(); draw(); },
  back() { setup.step--; keepSetup(); draw(); scrollTo(0, 0); },
  "cancel-setup"() { setup = null; keepSetup(); draw(); },
  async make(d, el) {
    if (state.plan && !sure(el, "This clears the progress on your current roadmap. Press it again to confirm.")) return;
    const ok = d.how === "starter" ? await op("starter") : d.how === "paste" ? await openPaste("roadmap", {}) : await startAi("roadmap", {});
    if (ok) endSetup();
  },
  "clear-chat": () => op("clearChat"),
};

async function startAiFrom(job, args) {
  await saveNow();
  if (job === "review") openStep = "end";
  if (await startAi(job, args)) {
    if (job === "lesson") { opened.add(`lesson.${args.id}`); draw(); }
  }
}

document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-act]");
  if (el && !el.disabled) Promise.resolve(ACTIONS[el.dataset.act](el.dataset, el)).catch((error) => { console.error(error); say("Something went wrong. Reload the page."); });
});

const FORMS = {
  async question() {
    const problem = QUESTIONS[setup.step].check();
    if (problem) { $("q-error").textContent = problem; return; }
    if (setup.step === QUESTIONS.length - 1) {
      try { await api("/api/op", { op: "profile", args: { profile: setup.form } }); } catch (error) { $("q-error").textContent = error.message; return; }
    }
    setup.step++;
    keepSetup();
    draw();
    scrollTo(0, 0);
  },
  async "add-task"() {
    const title = $("new-task").value.trim();
    if (title && (await op("addTask", { date: shown, task: { title, kind: "build", min: 30 } }))) { openStep = "two"; drafts.delete("new-task"); draw(); }
  },
  "add-app": () => saveRow(""),
  async feeds(form) {
    const button = form.querySelector("button");
    button.disabled = true;
    button.textContent = "Checking the links";
    if (await run(() => api("/api/feeds", { feeds: $("feeds").value.split("\n").map((x) => x.trim()).filter(Boolean) }))) { drafts.delete("feeds"); draw(); say("Saved. New articles appear on the Read tab."); }
  },
  async connect(form) {
    const provider = drafts.get("provider") || meta.provider || "claude";
    const button = form.querySelector(".pri");
    button.disabled = true;
    button.textContent = "Checking the key";
    const result = await run(() => api("/api/settings", { provider, key: $("key").value, model: $("model").value }));
    if (!result) return;
    models = result.models;
    drafts.delete("key"); drafts.delete("provider"); drafts.delete(`model.${provider}`);
    draw();
    say(`Connected to ${meta.providerName}.`);
  },
  async pair() {
    try { await api("/api/pair", { code: $("code").value }); } catch (error) { $("q-error").textContent = error.message; return; }
    await refresh(true);
  },
  async chat() {
    const message = $("ci").value.trim();
    if (!message) return;
    asked = message;
    $("ci").value = "";
    if (!(await startAi("chat", { message, date: shown })) && !$("ci").value) $("ci").value = message;
    asked = "";
    drawChat();
  },
};
document.addEventListener("submit", (e) => { e.preventDefault(); FORMS[e.target.dataset.form]?.(e.target); });
$("open").onclick = () => openChat();
$("close").onclick = closeChat;
addEventListener("keydown", (e) => { if (e.key === "Escape" && chatOpen && !$("paste").open) closeChat(); });
$("ci").addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); $("cf").requestSubmit(); } });
addEventListener("hashchange", async () => { await saveNow(); draw(); scrollTo(0, 0); });
document.addEventListener("visibilitychange", () => { document.hidden ? saveNow() : refresh(); });

await refresh(true);
tick();
setInterval(tick, 1000);
setInterval(() => { if (!document.hidden && state) refresh(); }, 6000);
