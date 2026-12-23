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
let openStep = null;    // null opens the next unfinished step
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

function aiButton(job, args, label, className = "go") {
  if (isRunning(job, args.id)) return `<p class="wait" role="status">${esc(meta.providerName)} is working on it. You can leave this page.</p>`;
  const data = `data-job="${job}" data-args="${esc(JSON.stringify(args))}"`;
  return `<span class="row"><button class="${className}" ${data} data-act="ai">${esc(label)}</button>${meta.provider ? `<button class="plain" ${data} data-act="paste">Copy and paste instead</button>` : ""}</span>`;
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
    <div class="row wide"><h2 id="paste-title">Use any chat, free plans too</h2><button data-act="close-paste">Close</button></div>
    <div><p class="label">1. Copy this request</p><textarea id="paste-prompt" rows="5" readonly>${esc(prompt)}</textarea><p style="margin-top:10px"><button class="go" data-act="copy">Copy</button></p></div>
    <div><p class="label">2. Paste it into your chat</p><p class="row"><a class="button" href="https://claude.ai/new" target="_blank" rel="noopener">Open Claude</a><a class="button" href="https://chatgpt.com/" target="_blank" rel="noopener">Open ChatGPT</a></p></div>
    <div><label for="paste-reply">3. Paste the whole answer here</label><textarea id="paste-reply" rows="5"></textarea><p class="error" id="paste-error" role="alert"></p><p style="margin-top:10px"><button class="go" data-act="save-paste" data-job="${job}" data-args="${esc(JSON.stringify(args))}">Save the answer</button></p></div>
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
const DONE_WORDS = { done: "Done", self: "Solved alone", hint: "Used a hint", stuck: "Stuck" };
const KIND_WORDS = { learn: "Learn", practice: "Practice", build: "Build", review: "Review", test: "Test", apply: "Apply" };
const logOf = (d) => state.log[d] || {};
const marked = (d, id) => logOf(d).t?.[id] || "";
const active = (d) => Object.keys(logOf(d).t || {}).length > 0 || Object.keys(logOf(d).r || {}).length > 0 || Boolean(logOf(d).closed);
const planned = () => Object.keys(state.plan?.days || {}).sort();
const everyTask = () => planned().flatMap((date) => state.plan.days[date].tasks.map((task) => ({ date, task })));
const isStudyDay = (d) => !state.profile.daysOff.includes(dateOf(d).getDay());

/** Past tasks that needed help and are due again, oldest first. */
const dueRedo = (d) => Object.entries(state.reviews)
  .filter(([, r]) => r.due <= d)
  .sort((a, b) => a[1].due.localeCompare(b[1].due))
  .map(([id]) => everyTask().find((x) => x.task.id === id)?.task)
  .filter(Boolean).slice(0, 3);

function streak() {
  let n = 0;
  for (let d = active(now) ? now : addDays(now, -1); d >= state.profile.start; d = addDays(d, -1)) {
    if (active(d)) n++;
    else if (isStudyDay(d)) break;
  }
  return n;
}

function ground() {
  const { start, deadline } = state.profile;
  let total = 0; let due = 0; let walked = 0;
  for (let d = start; d <= deadline; d = addDays(d, 1)) {
    const tasks = state.plan.days[d]?.tasks || [];
    if (isStudyDay(d)) { total++; if (d < now) due++; }
    if (tasks.length && tasks.filter((t) => marked(d, t.id)).length >= tasks.length / 2) walked++;
  }
  return { total, walked: Math.min(1, walked / total), due: due / total, days: walked };
}

function prose(source) {
  return String(source || "").split(/```[\w+#-]*\n?/).map((part, i) => {
    if (i % 2) return `<pre><code>${esc(part.replace(/\n$/, ""))}</code></pre>`;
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

/* ---------- Today ---------- */
function markButtons(task, date, action = "mark") {
  const current = action === "mark" ? marked(date, task.id) : logOf(date).r?.[task.id] || "";
  const choices = task.kind === "practice" ? ["self", "hint", "stuck"] : ["done"];
  return choices.map((s) => `<button data-act="${action}" data-id="${task.id}" data-status="${current === s ? "" : s}" aria-pressed="${current === s}">${s === "done" ? "Mark done" : DONE_WORDS[s]}</button>`).join("");
}

function taskLinks(task) {
  if (task.url) return `<a class="button" href="${esc(task.url)}" target="_blank" rel="noopener">Open</a>`;
  if (!task.find) return "";
  const q = encodeURIComponent(task.find);
  return `<a class="button" href="https://www.youtube.com/results?search_query=${q}" target="_blank" rel="noopener">Find a video</a><a class="button" href="https://www.google.com/search?q=${q}" target="_blank" rel="noopener">Find an article</a>`;
}

function lessonPart(task) {
  const lesson = state.lessons[task.id];
  if (!lesson) return ["learn", "build", "review"].includes(task.kind) ? aiButton("lesson", { id: task.id }, "Write me a lesson on this", "") : "";
  const key = `lesson.${task.id}`;
  return fold(key, `Lesson: ${lesson.title}`, `<div class="lesson stack">
    <div class="prose">${prose(lesson.read)}</div>
    <div><label for="${key}.n">Your notes, in your own words</label><textarea id="${key}.n" data-draft="${key}.n" data-lesson="${task.id}" rows="4">${typed(`${key}.n`, lesson.mine)}</textarea></div>
    ${lesson.points.length ? fold(`${key}.p`, "Compare with the key points", `<ul>${lesson.points.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`) : ""}
    ${lesson.questions.map((q, i) => `<div><label for="${key}.${i}">${i + 1}. ${esc(q.q)}</label><textarea id="${key}.${i}" data-draft="${key}.${i}" data-lesson="${task.id}" rows="3">${typed(`${key}.${i}`, q.mine)}</textarea>${fold(`${key}.${i}.a`, "Show a model answer", `<p>${esc(q.a)}</p>`)}</div>`).join("")}
    <div>${aiButton("check", { id: task.id }, "Check my answers")}</div>
    ${lesson.feedback ? `<div class="reply prose">${prose(lesson.feedback)}</div>` : ""}
  </div>`);
}

function taskBody(task, date) {
  return `${task.why ? `<p>${esc(task.why)}</p>` : ""}
    <div class="row">${taskLinks(task)}<button data-act="timer" data-min="${task.min}" data-name="${esc(task.title)}">Start ${task.min} min</button></div>
    ${lessonPart(task)}
    <div class="row">${markButtons(task, date)}${task.own ? `<button class="plain" data-act="remove-task" data-id="${task.id}">Remove</button>` : ""}</div>`;
}

function drawToday() {
  const day = state.plan.days[shown];
  const log = logOf(shown);
  const redone = Object.keys(log.r || {}).map((id) => everyTask().find((x) => x.task.id === id)?.task).filter(Boolean);
  const redo = [...redone, ...(shown === now ? dueRedo(now).filter((t) => !redone.includes(t)) : [])];
  const tasks = log.busy ? (day?.tasks || []).slice(0, 1) : day?.tasks || [];

  const steps = tasks.map((t) => ({ id: t.id, title: t.title, note: `${KIND_WORDS[t.kind]}, ${t.min} min`, done: marked(shown, t.id), body: () => taskBody(t, shown) }));
  if (redo.length && !log.busy) {
    steps.push({ id: "redo", title: "Redo what needed help", note: `${plural(redo.length, "problem")} from earlier days`, done: redo.every((t) => log.r?.[t.id]) ? "done" : "", body: () => `<p>Start from a blank page. If you solve one alone, it comes back later and then leaves the list.</p>${redo.map((t) => `<div class="redo"><b>${esc(t.title)}</b><div class="row">${taskLinks(t)}${markButtons(t, shown, "redo")}</div></div>`).join("")}` });
  }
  if (tasks.length || active(shown)) {
    steps.push({ id: "end", title: "Close the day", note: log.closed ? "Closed" : "One line is enough", done: log.closed ? "done" : "", body: () => `
      <div><label for="note">What did you miss or learn today?</label><textarea id="note" data-draft="note.${shown}" rows="3">${typed(`note.${shown}`, log.note)}</textarea></div>
      <div class="row">${log.closed ? "" : `<button data-act="close-day">Close the day</button>`}${aiButton("review", { date: shown }, log.review ? "Review it again" : "Close and get a review", log.review ? "" : "go")}</div>
      ${log.review ? `<div class="reply prose">${prose(log.review)}</div>` : ""}` });
  }
  const next = steps.find((s) => !s.done);
  const open = openStep ?? next?.id;

  const slipped = planned().filter((d) => d < now && !active(d)).length;
  const last = planned().at(-1);
  const callouts = shown !== now ? "" : `${slipped ? `<div class="callout"><p>${plural(slipped, "planned day")} went by untouched. That happens. Move the plan forward and continue from today.</p><button data-act="shift">Move my plan forward</button></div>` : ""}
    ${!slipped && (!last || last <= addDays(now, 1)) && (last || now) < state.profile.deadline ? `<div class="callout"><p>Your planned days run out ${last > now ? "tomorrow" : last === now ? "tonight" : "here"}. The next ones are built from your real results.</p>${aiButton("week", {}, "Plan the next days")}</div>` : ""}`;

  view.innerHTML = `
    <div class="days"><button data-act="day" data-to="${addDays(shown, -1)}" aria-label="Previous day">←</button><button data-act="day" data-to="${now}" ${shown === now ? "disabled" : ""}>Today</button><button data-act="day" data-to="${addDays(shown, 1)}" aria-label="Next day">→</button>${day ? `<button class="busy" data-act="busy" aria-pressed="${Boolean(log.busy)}">Busy day</button>` : ""}</div>
    <h1>${esc(day ? day.focus : shown > now ? "Not planned yet" : "Nothing planned")}</h1>
    <p class="mute" style="margin-top:8px">${nice(shown, { weekday: "long", day: "numeric", month: "long" })}${log.min ? `, ${log.min} focused minutes` : ""}</p>
    <p class="lead">${esc(log.busy ? "One task today. Then you are done." : day ? day.key : isStudyDay(shown) ? "Add a task of your own, or plan the next days." : "This is your day off. Rest is part of the plan.")}</p>
    ${callouts}
    <ol class="steps">${steps.map((s) => `<li class="step ${s.done ? "done" : ""} ${s === next ? "now" : ""} ${s.id === open ? "open" : ""}"><button data-act="step" data-id="${s.id}" aria-expanded="${s.id === open}"><b>${esc(s.title)}</b><small>${esc(s.note)}${s.done && s.id !== "end" ? `. ${DONE_WORDS[s.done]}` : ""}</small></button>${s.id === open ? `<div class="body">${s.body()}</div>` : ""}</li>`).join("")}</ol>
    <form class="row" data-form="add-task" style="margin-top:20px"><input id="new-task" aria-label="Add your own task" placeholder="Add your own task" data-draft="new-task" value="${typed("new-task", "")}" maxlength="200" required style="flex:1 1 220px;width:auto"><button>Add</button></form>`;
}

/* ---------- Roadmap ---------- */
function trail(g) {
  const { phases, milestones } = state.plan;
  const { start, deadline } = state.profile;
  const rise = 74;
  const height = phases.length * rise + 60;
  let d = "";
  phases.forEach((_, i) => {
    const y = height - 40 - i * rise;
    const [a, b] = i % 2 ? [700, 100] : [100, 700];
    d += i ? ` A${rise / 2} ${rise / 2} 0 0 ${i % 2 ? 0 : 1} ${a} ${y} L${b} ${y}` : `M${a} ${y} L${b} ${y}`;
  });
  const span = Math.max(1, (dateOf(deadline) - dateOf(start)) / 864e5);
  const at = (date) => Math.min(1, Math.max(0, (dateOf(date) - dateOf(start)) / 864e5 / span));
  return `<figure class="trail"><svg viewBox="0 0 800 ${height}" role="img" aria-label="You have covered ${Math.round(g.walked * 100)} percent of the trail">
    <path id="trail-path" class="path" d="${d}"/><path class="walked" id="trail-walked" d="${d}"/>
    ${milestones.map((m) => `<rect class="post" data-at="${at(m.date)}" width="9" height="24" rx="2"><title>${esc(m.title)}</title></rect>`).join("")}
    ${phases.map((_, i) => `<text x="${i % 2 ? 750 : 50}" y="${height - 31 - i * rise}" text-anchor="middle">${i + 1}</text>`).join("")}
    <circle class="me" data-at="${g.walked}" r="12"/></svg></figure>`;
}

function placeOnTrail(g) {
  const path = $("trail-path");
  const length = path.getTotalLength();
  const walked = $("trail-walked");
  walked.style.strokeDasharray = `${g.walked * length} ${length}`;
  walked.style.opacity = g.walked ? 1 : 0;
  for (const mark of view.querySelectorAll("[data-at]")) {
    const p = path.getPointAtLength(mark.dataset.at * length);
    if (mark.tagName === "circle") { mark.setAttribute("cx", p.x); mark.setAttribute("cy", p.y); }
    else { mark.setAttribute("x", p.x - 4.5); mark.setAttribute("y", p.y - 12); }
  }
}

function drawRoadmap() {
  const g = ground();
  const behind = Math.round((g.due - g.walked) * g.total);
  view.innerHTML = `
    <h1>${esc(state.plan.title)}</h1>
    <p class="lead">${esc(state.plan.summary)}</p>
    ${trail(g)}
    <p class="lead" style="margin-top:0">${g.days} of ${plural(g.total, "study day")} covered. ${behind > 1 ? `You are ${behind} days behind the plan.` : behind < -1 ? `You are ${-behind} days ahead.` : "You are on pace."}</p>
    <section><h2>Phases</h2>${state.plan.phases.map((p, i) => `<div class="phase ${p.from <= now && now <= p.to ? "here" : ""}"><b>${i + 1}</b><div><h3>${esc(p.title)}</h3><p class="mute">${nice(p.from)} to ${nice(p.to)}</p>${p.why ? `<p style="margin-top:6px">${esc(p.why)}</p>` : ""}<p class="mute" style="margin-top:6px">${esc(p.topics.join(", "))}</p></div></div>`).join("")}</section>
    <section><h2>Milestones</h2>${state.plan.milestones.map((m) => `<div class="line"><b>${nice(m.date)}</b><div><b>${esc(m.title)}</b><p class="mute">${esc(m.why)}</p></div></div>`).join("")}</section>
    <section><h2>Planned days</h2>${planned().map((d) => { const day = state.plan.days[d]; const done = day.tasks.filter((t) => marked(d, t.id)).length; return `<button class="line" data-act="day" data-to="${d}"><b>${nice(d, { weekday: "short", day: "numeric", month: "short" })}</b><span><b>${esc(day.focus)}</b><br><small>${esc(day.tasks.map((t) => t.title).join(". "))}${done ? `. ${done} of ${day.tasks.length} done` : ""}</small></span></button>`; }).join("")}
    ${planned().at(-1) < state.profile.deadline ? `<div class="callout"><p>Later days are planned a week at a time, from your real results.</p>${aiButton("week", {}, "Plan the next days", "")}</div>` : ""}</section>`;
  placeOnTrail(g);
}

/* ---------- Applied ---------- */
const APP_FIELDS = [["company", "Company", "text"], ["role", "Role", "text"], ["where", "Where you applied", "text"], ["date", "Date", "date"], ["status", "Status", "status"], ["follow", "Follow up on", "date"], ["link", "Link", "url"], ["note", "Note", "text"]];

function appCells(app, prefix) {
  return APP_FIELDS.map(([name, label, type]) => {
    const id = `${prefix}.${name}`;
    const value = drafts.has(id) ? drafts.get(id) : app[name] ?? "";
    const control = type === "status"
      ? `<select id="${id}" name="${name}" data-draft="${id}" aria-label="${label}">${meta.appStatuses.map((s) => `<option ${s === value ? "selected" : ""}>${s}</option>`).join("")}</select>`
      : `<input id="${id}" name="${name}" data-draft="${id}" aria-label="${label}" type="${type}" value="${esc(value)}" ${type === "url" ? 'placeholder="https://"' : ""}>`;
    return `<td data-label="${label}" class="${["company", "status"].includes(name) ? "brief" : ""}">${control}</td>`;
  }).join("");
}

function drawApplied() {
  const all = [...state.apps].reverse();
  const rows = all.filter((a) => !filter || a.status === filter);
  const weekAgo = addDays(now, -6);
  const waiting = all.filter((a) => a.follow && a.follow <= now && !["Offer", "Rejected"].includes(a.status));
  view.innerHTML = `
    <h1>Where you applied</h1>
    <p class="lead">${all.length ? `${plural(all.length, "application")} so far, ${all.filter((a) => a.date >= weekAgo && a.date <= now).length} in the last 7 days.` : "Your own table. Write down every place you apply, so nothing gets forgotten."}</p>
    ${waiting.length ? `<div class="callout"><p>Time to follow up: ${waiting.map((a) => esc(a.company)).join(", ")}.</p></div>` : ""}
    <div class="row" style="margin-top:26px"><button data-act="filter" data-status="" aria-pressed="${!filter}">All</button>${meta.appStatuses.filter((s) => all.some((a) => a.status === s)).map((s) => `<button data-act="filter" data-status="${s}" aria-pressed="${filter === s}">${s} ${all.filter((a) => a.status === s).length}</button>`).join("")}${all.length ? `<button class="plain" data-act="csv">Download as a spreadsheet</button>` : ""}</div>
    <div class="sheet"><table><thead><tr>${APP_FIELDS.map((f) => `<th scope="col">${f[1]}</th>`).join("")}<td></td></tr></thead><tbody>
      <tr class="add" data-app="">${appCells({ status: "Applied", date: now }, "app.new")}<td><button class="go" data-act="add-app">Add</button></td></tr>
      ${rows.map((a) => `<tr data-app="${esc(a.id)}" class="${opened.has(`app.${a.id}`) ? "open" : ""}">${appCells(a, `app.${a.id}`)}<td><button class="plain more" data-act="more" data-id="${esc(a.id)}" aria-expanded="${opened.has(`app.${a.id}`)}">${opened.has(`app.${a.id}`) ? "Less" : "All details"}</button><button class="plain" data-act="remove-app" data-id="${esc(a.id)}" aria-label="Remove ${esc(a.company)}">Remove</button></td></tr>`).join("")}
    </tbody></table></div>
    ${all.length ? `<p class="mute">Change any cell. It saves by itself.</p>` : ""}`;
}

const readRow = (tr) => ({ id: tr.dataset.app, ...Object.fromEntries([...tr.querySelectorAll("[name]")].map((x) => [x.name, x.value])) });
const clearRow = (id) => { for (const [name] of APP_FIELDS) drafts.delete(`app.${id || "new"}.${name}`); };
async function saveRow(tr) {
  const app = readRow(tr);
  if (app.link && !/^https:\/\/\S+\.\S+/.test(app.link)) return say("Start the link with https://");
  if (await op("saveApp", { app })) { clearRow(app.id); draw(); }
}

function downloadCsv() {
  // A leading quote stops spreadsheets from running a cell that starts like a formula.
  const cell = (v) => `"${String(v ?? "").replace(/^([=+\-@\t\r])/, "'$1").replace(/"/g, '""')}"`;
  const rows = [APP_FIELDS.map((f) => f[1]), ...state.apps.map((a) => APP_FIELDS.map((f) => a[f[0]]))];
  const url = URL.createObjectURL(new Blob([`\ufeff${rows.map((r) => r.map(cell).join(",")).join("\r\n")}`], { type: "text/csv" }));
  Object.assign(document.createElement("a"), { href: url, download: "applications.csv" }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ---------- Progress ---------- */
function drawProgress() {
  const practice = everyTask().filter(({ task }) => task.kind === "practice");
  const minutes = Object.values(state.log).reduce((n, l) => n + (l.min || 0), 0);
  const activeDays = Object.keys(state.log).filter(active).length;
  const topics = new Map();
  for (const { date, task } of practice) {
    const name = task.topic || state.plan.days[date].focus;
    const t = topics.get(name) || { self: 0, hint: 0, stuck: 0, all: 0 };
    t.all++;
    if (marked(date, task.id)) t[marked(date, task.id)]++;
    topics.set(name, t);
  }
  const monday = addDays(now, -((dateOf(now).getDay() + 6) % 7));
  const first = addDays(monday, -77);
  let squares = "";
  for (let i = 0; i < 84; i++) {
    const d = addDays(first, i);
    const tasks = state.plan.days[d]?.tasks || [];
    const n = tasks.filter((t) => marked(d, t.id)).length;
    const level = d > now ? "future" : tasks.length && n >= tasks.length ? "full" : active(d) ? "some" : "";
    squares += `<i class="${level} ${d === now ? "today" : ""}" title="${nice(d)}: ${n} of ${tasks.length} done"></i>`;
  }
  const waiting = Object.entries(state.reviews).map(([id, r]) => ({ due: r.due, task: everyTask().find((x) => x.task.id === id)?.task })).filter((x) => x.task).sort((a, b) => a.due.localeCompare(b.due));
  const notes = Object.keys(state.log).filter((d) => state.log[d].note || state.log[d].review).sort().reverse();
  view.innerHTML = `
    <h1>How it is going</h1>
    <p class="lead">Built only from what you mark. If you used a hint, say so.</p>
    <div class="figures"><div><b>${streak()}</b>day streak</div><div><b>${activeDays}</b>days studied</div><div><b>${practice.filter(({ date, task }) => marked(date, task.id) === "self").length}</b>solved alone</div><div><b>${(minutes / 60).toFixed(minutes < 600 && minutes ? 1 : 0)}</b>focused hours</div></div>
    <section><h2>Last 12 weeks</h2><p class="mute">Days off do not break your streak.</p><div class="squares" role="img" aria-label="${activeDays} active days">${squares}</div></section>
    ${topics.size ? `<section><h2>Practice by topic</h2>${[...topics].map(([name, t]) => `<div class="topic"><b>${esc(name)}</b><div class="bar">${["self", "hint", "stuck"].map((k, i) => t[k] ? `<i style="width:${(t[k] / t.all) * 100}%;background:var(--s${i + 1})"></i>` : "").join("")}</div><span class="mute">${t.self + t.hint + t.stuck ? `${t.self} alone, ${t.hint} hint, ${t.stuck} stuck` : `${t.all} to do`}</span></div>`).join("")}</section>` : ""}
    <section><h2>Coming back to you</h2>${waiting.length ? waiting.map((x) => `<div class="line"><b>${x.due <= now ? "Now" : nice(x.due)}</b><span>${esc(x.task.title)}</span></div>`).join("") : `<p class="mute">Problems that needed a hint return here after 2, 7 and 21 days.</p>`}</section>
    ${notes.length ? `<section><h2>Your days</h2>${notes.map((d) => `<div class="line"><b>${nice(d)}</b><div class="prose">${state.log[d].note ? `<p>${esc(state.log[d].note)}</p>` : ""}${state.log[d].review ? fold(`review.${d}`, "Review", prose(state.log[d].review)) : ""}</div></div>`).join("")}</section>` : ""}`;
}

/* ---------- Settings ---------- */
const shellQuote = (s) => (/[^\w./:\\-]/.test(s) ? `"${s}"` : s);

function connectForm() {
  const chosen = drafts.get("provider") || meta.provider || "claude";
  const p = meta.providers.find((x) => x.id === chosen);
  return `<form class="stack" data-form="connect" style="margin-top:16px">
    <div class="row">${meta.providers.map((x) => `<button type="button" data-act="provider" data-id="${x.id}" aria-pressed="${x.id === chosen}">${x.name}</button>`).join("")}</div>
    <div><label for="key">${p.name} API key</label><input id="key" type="password" autocomplete="off" data-draft="key" value="${typed("key", "")}" placeholder="${p.hasKey ? "Saved. Paste a new one to replace it" : "Paste your key"}"><p class="mute" style="margin-top:6px"><a href="${p.keysPage}" target="_blank" rel="noopener">Get a ${p.name} key</a>. It is billed for what you use, separately from a ${p.name} subscription.${p.fromEnv ? " A key from your system settings is in use." : ""}</p></div>
    <div><label for="model">Model</label><input id="model" list="models" data-draft="model.${p.id}" value="${typed(`model.${p.id}`, p.model)}"><datalist id="models">${models.map((m) => `<option value="${esc(m)}">`).join("")}</datalist></div>
    <div class="row"><button class="go">${meta.provider === chosen ? "Save" : `Connect ${p.name}`}</button>${p.hasKey && !p.fromEnv ? `<button type="button" class="plain" data-act="forget-key" data-id="${p.id}">Remove the saved key</button>` : ""}</div>
  </form>`;
}

function ownAssistant() {
  const command = meta.command.map(shellQuote).join(" ");
  const config = JSON.stringify({ mcpServers: { switchback: { command: meta.command[0], args: meta.command.slice(1) } } }, null, 2);
  return `<p class="mute">Your assistant writes the roadmap and lessons, and they appear here. This uses your normal plan, with its normal limits.</p>
    ${fold("own.claude", "Claude Code", `<div class="stack"><p>Run this once in a terminal. Then open Claude Code and say "make my Switchback roadmap".</p><pre><code>claude mcp add --scope user --transport stdio switchback -- ${esc(command)}</code></pre></div>`)}
    ${fold("own.codex", "ChatGPT desktop app or Codex", `<div class="stack"><p>Run this once in a terminal with Codex installed. The ChatGPT desktop app shares the same setup.</p><pre><code>codex mcp add switchback -- ${esc(command)}</code></pre></div>`)}
    ${fold("own.desktop", "Claude Desktop", `<div class="stack"><p>In Claude Desktop, open Settings, Developer, Edit Config. Add this and restart Claude Desktop.</p><pre><code>${esc(config)}</code></pre></div>`)}`;
}

function drawSettings() {
  const ai = meta.local ? `
    <section><h2>Your AI</h2><p>${meta.provider ? `Connected to ${meta.providerName}.` : "Not connected. Every AI button still works by copy and paste."}</p>
      <h3 style="margin-top:28px">Use an API key</h3>${connectForm()}
      <h3 style="margin-top:36px">Use the subscription you already pay for</h3>${ownAssistant()}</section>
    <section><h2>On your phone</h2>${meta.phone.on ? `<p>Connect your phone to the same Wi-Fi and open:</p><p style="font-size:24px;font-weight:750;margin:10px 0;overflow-wrap:anywhere">${esc(meta.phone.url)}</p><p>Then enter this code: <b style="font-size:24px;letter-spacing:.08em">${esc(meta.phone.code)}</b></p><p class="mute" style="margin:10px 0 16px">Add the page to your home screen to open it like an app. It works while this computer is on and Switchback is running. Use it only on a Wi-Fi network you trust.</p><button data-act="phone" data-on="">Turn off and sign out phones</button>` : `<p style="margin-bottom:14px">${meta.phone.available ? "Open the same plan on your phone over your Wi-Fi." : "Connect this computer to Wi-Fi first, then restart Switchback."}</p><button data-act="phone" data-on="1" ${meta.phone.available ? "" : "disabled"}>Turn on phone access</button>`}</section>`
    : `<section><h2>Your AI and phone access</h2><p>${meta.provider ? `Connected to ${meta.providerName}. ` : ""}For your safety, change these on the computer that runs Switchback.</p></section>`;
  view.innerHTML = `<h1>Settings</h1>${ai}
    <section><h2>Daily reminder</h2><p style="margin-bottom:14px">Add your study days and milestones to your phone or computer calendar. It rings at ${esc(state.profile.remind)}.</p><a class="button" href="/api/calendar" download>Download the calendar file</a></section>
    <section><h2>Your answers</h2><p style="margin-bottom:14px">${esc(state.profile.goal)}, by ${nice(state.profile.deadline, { day: "numeric", month: "long", year: "numeric" })}.</p><button data-act="edit-answers">Change my answers</button></section>
    <section><h2>Your data</h2><p style="margin-bottom:14px">Everything stays in ${meta.local ? `<code>${esc(meta.dataDir)}</code>` : "a folder on your computer"}. Only what you ask the AI about is sent to it.</p>
      <div class="row"><a class="button" href="/api/backup" download>Download a backup</a><label class="button" style="margin:0">Restore a backup<input type="file" id="restore" accept="application/json,.json" hidden></label><button class="plain" data-act="start-over">Start over</button></div></section>`;
}

/* ---------- the questions ---------- */
const BLANK = { goal: "", kind: "coding", topics: "", deadline: "", hours: 2, daysOff: [], level: "", known: "", weak: "", work: "", style: "steady", language: "English", remind: "19:00", name: "" };
const field = (name, label, hint = "", rows = 0) => `<div><label for="q-${name}">${label}</label>${rows ? `<textarea id="q-${name}" data-setup="${name}" rows="${rows}">${esc(setup.form[name])}</textarea>` : `<input id="q-${name}" data-setup="${name}" value="${esc(setup.form[name])}">`}${hint ? `<p class="mute" style="margin-top:6px">${hint}</p>` : ""}</div>`;
const pick = (name, value, label, extra = "") => `<button type="button" class="${extra ? "choice" : ""}" data-act="pick" data-name="${name}" data-value="${esc(value)}" aria-pressed="${String(setup.form[name]) === String(value)}">${label}${extra ? `<span>${extra}</span>` : ""}</button>`;

const QUESTIONS = [
  { title: "What do you want to reach?", body: () => `${field("goal", "Your goal, in one line", "For example: get a backend job, or pass my statistics exam.")}
      <div><p class="label">What kind of goal is it?</p><div class="stack" style="gap:10px">${pick("kind", "coding", "Coding interviews", "Data structures, algorithms, contests")}${pick("kind", "web", "Web development", "Build and ship real sites and apps")}${pick("kind", "other", "Something else", "An exam, a language, any subject")}</div></div>
      ${setup.form.kind === "other" ? field("topics", "Topics to cover, separated by commas", "Leave it empty if you want an AI to choose them.", 3) : ""}`,
    check: () => (setup.form.goal.trim() ? "" : "Write your goal first.") },
  { title: "By when?", body: () => `<div class="row">${[[30, "1 month"], [60, "2 months"], [90, "3 months"], [180, "6 months"]].map(([n, label]) => pick("deadline", addDays(now, n), label)).join("")}</div>
      <div><label for="q-deadline">Or choose a date</label><input type="date" id="q-deadline" data-setup="deadline" min="${addDays(now, 1)}" value="${esc(setup.form.deadline)}"></div>`,
    check: () => (setup.form.deadline > now ? "" : "Choose a date after today.") },
  { title: "How much time do you really have?", body: () => `<div><p class="label">Hours on a normal day</p><div class="row">${[0.5, 1, 2, 3, 4, 6].map((n) => pick("hours", n, n === 0.5 ? "½" : n)).join("")}</div><p class="mute" style="margin-top:8px">Choose what you can keep on a bad week, not your best day.</p></div>
      <div><p class="label">Days off every week</p><div class="row">${WEEKDAYS.map((w, i) => `<button type="button" data-act="day-off" data-value="${i}" aria-pressed="${setup.form.daysOff.includes(i)}">${w}</button>`).join("")}</div></div>`,
    check: () => (setup.form.daysOff.length < 7 ? "" : "Keep at least one study day.") },
  { title: "Where do you stand today?", body: () => `${field("level", "Describe your level honestly", "What you have done, what you forgot, how long ago.", 3)}${field("known", "Topics you already know well", "Separate them with commas.")}${field("weak", "What do you struggle with?", "", 2)}`, check: () => "" },
  { title: "What are you already working on?", body: () => field("work", "Your job, projects or course work", "Your roadmap can turn real work into lessons. Leave out anything confidential. You can skip this.", 4), check: () => "" },
  { title: "How should it treat you?", body: () => `<div class="stack" style="gap:10px">${pick("style", "gentle", "Gentle", "Easy to restart after a bad day")}${pick("style", "steady", "Steady", "A clear plan with room for life")}${pick("style", "strict", "Strict", "Demanding, and honest when you slip")}</div>${field("language", "Language for your lessons and reviews")}<div><label for="q-remind">Remind me at</label><input type="time" id="q-remind" data-setup="remind" value="${esc(setup.form.remind)}"></div>`, check: () => "" },
];

function drawSetup() {
  const mark = `<div class="brand">${document.querySelector("#top .brand").innerHTML}</div>`;
  const marks = `<div class="marks" role="img" aria-label="Step ${setup.step + 1} of ${QUESTIONS.length + 1}">${[...QUESTIONS, 0].map((_, i) => `<i class="${i < setup.step ? "done" : i === setup.step ? "now" : ""}"></i>`).join("")}</div>`;
  if (setup.step < QUESTIONS.length) {
    const q = QUESTIONS[setup.step];
    view.innerHTML = `<form class="ask" data-form="question" novalidate>${mark}${marks}<h1>${q.title}</h1><div class="stack">${q.body()}</div><p class="error" id="q-error" role="alert"></p><div class="row"><button class="go">Next</button>${setup.step ? `<button type="button" class="plain" data-act="back">Back</button>` : ""}${state.profile && state.plan ? `<button type="button" class="plain" data-act="cancel-setup">Cancel</button>` : ""}</div></form>`;
    return;
  }
  const busy = isRunning("roadmap");
  view.innerHTML = `<div class="ask">${mark}${marks}<h1>${busy ? "Your roadmap is being written" : "Who should write your roadmap?"}</h1>${state.plan ? `<p class="lead">A new roadmap replaces the current one and clears its progress. Your applications stay.</p>` : ""}<div class="stack">
    ${busy ? `<p class="wait" role="status">${esc(meta.providerName)} is planning it. This can take a few minutes.</p>` : `
    ${meta.provider ? `<button class="choice go" data-act="make" data-how="ai">${esc(meta.providerName)}, now<span>Uses the account you connected</span></button>` : ""}
    <button class="choice" data-act="make" data-how="paste">Claude or ChatGPT, by copy and paste<span>Works with any account, free ones too</span></button>
    ${!meta.provider && meta.local ? fold("connect", "Connect an API key, so it is one tap from now on", connectForm()) : ""}
    ${meta.local ? fold("own", "Let Claude Code, Claude Desktop or the ChatGPT app write it", ownAssistant()) : ""}
    <button class="choice" data-act="make" data-how="starter">No AI, use a ready-made roadmap<span>Fitted to your dates, hours and topics</span></button>`}
  </div>${busy ? "" : `<div class="row"><button class="plain" data-act="back">Back</button>${state.plan ? `<button class="plain" data-act="cancel-setup">Keep my current roadmap</button>` : ""}</div>`}</div>`;
}
const planMark = () => (state.plan ? `${state.plan.title}|${planned().length}|${Object.values(state.plan.days)[0]?.tasks[0]?.id}` : "");
const keepSetup = () => memory.set("setup", setup);
function endSetup() { setup = null; keepSetup(); shown = now; openStep = null; location.hash = "today"; draw(); scrollTo(0, 0); }

/* ---------- pairing a phone ---------- */
function drawPair() {
  $("top").hidden = true;
  $("coach-open").hidden = true;
  view.innerHTML = `<form class="ask" data-form="pair"><div class="brand">${document.querySelector("#top .brand").innerHTML}</div><h1>Enter the code</h1><p class="lead">It is in Settings, under "On your phone", on the computer that runs Switchback.</p><div class="stack"><input id="code" aria-label="Code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" required style="font-size:28px;letter-spacing:.15em"></div><p class="error" id="q-error" role="alert"></p><button class="go">Open my plan</button></form>`;
}

/* ---------- coach ---------- */
function drawCoach() {
  if (!$("coach").open) return;
  const pending = isRunning("chat");
  if (!$("coach-form")) {
    $("coach").innerHTML = `<div class="row wide"><h2 id="coach-title">Your coach</h2><button data-act="close-coach">Close</button></div><div id="coach-log" aria-live="polite"></div><form id="coach-form" data-form="chat"><label for="coach-text">Ask, or paste code with a bug</label><textarea id="coach-text" rows="3" maxlength="12000" required></textarea><p class="row" style="margin-top:10px"><button class="go">Send</button><button type="button" class="plain" data-act="clear-chat">Clear</button></p></form>`;
  }
  const log = $("coach-log");
  const html = (state.chat.map((m) => (m.who === "me" ? `<div class="me">${esc(m.text)}</div>` : `<div class="prose">${prose(m.text)}</div>`)).join("") || `<p class="mute">It knows your goal and today's tasks. When you are stuck, it gives a hint before the answer.</p>`)
    + (pending ? `${asked ? `<div class="me">${esc(asked)}</div>` : ""}<p class="wait">Thinking</p>` : "");
  if (log.dataset.html !== html) { log.innerHTML = html; log.dataset.html = html; log.scrollTop = log.scrollHeight; }
  $("coach-form").querySelector(".go").disabled = pending;
}
let asked = "";

/* ---------- drawing ---------- */
const VIEWS = { today: drawToday, roadmap: drawRoadmap, applied: drawApplied, progress: drawProgress, settings: drawSettings };
const current = () => (Object.hasOwn(VIEWS, location.hash.slice(1)) ? location.hash.slice(1) : "today");

function draw() {
  if (!state) return;
  const focus = document.activeElement?.id;
  const at = view.contains(document.activeElement) && "selectionStart" in document.activeElement ? [document.activeElement.selectionStart, document.activeElement.selectionEnd] : null;
  if (!setup && (!state.profile || !state.plan)) setup = { step: state.profile ? QUESTIONS.length : 0, before: planMark(), form: { ...BLANK, deadline: addDays(now, 60), ...state.profile } };
  $("top").hidden = Boolean(setup);
  $("coach-open").hidden = Boolean(setup);
  view.className = !setup && current() === "applied" ? "wide" : "";
  if (setup) drawSetup();
  else {
    VIEWS[current()]();
    for (const a of document.querySelectorAll("nav a")) a.hash === `#${current()}` ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current");
  }
  if (focus && view.querySelector(`#${CSS.escape(focus)}`)) {
    const el = $(focus);
    el.focus({ preventScroll: true });
    if (at?.[0] != null) try { el.setSelectionRange(...at); } catch { /* date and number fields have no caret */ }
  }
  drawCoach();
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
  if (row?.dataset.app) return saveRow(row);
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
function tick() {
  $("clock").hidden = !timer;
  if (timer) {
    const left = Math.max(0, Math.round((timer.end - Date.now()) / 1000));
    $("clock-time").textContent = `${Math.floor(left / 60)}:${pad(left % 60)}`;
    $("clock-name").textContent = left ? timer.name : "Time is up. Mark how it went.";
    document.title = left ? `${$("clock-time").textContent} Switchback` : "Time is up";
  } else document.title = "Switchback";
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
$("clock-stop").onclick = stopTimer;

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
  step(d, el) { openStep = el.getAttribute("aria-expanded") === "true" ? "" : d.id; draw(); },
  async mark(d) { await saveNow(); openStep = d.status ? null : d.id; await op("mark", { id: d.id, status: d.status, date: now }); },
  redo: (d) => (d.status ? op("redo", { id: d.id, status: d.status, date: shown }) : null),
  busy: () => { openStep = null; return op("busy", { date: shown, busy: !logOf(shown).busy }); },
  shift: () => op("shift"),
  timer(d) { timer = { start: Date.now(), end: Date.now() + d.min * 60_000, name: d.name, date: now }; memory.set("timer", timer); tick(); },
  "remove-task": (d, el) => sure(el, "Press Remove again to delete this task.") && op("removeTask", { id: d.id }),
  async "close-day"() { await saveNow(); openStep = "end"; await op("close", { date: shown }); },
  filter(d) { filter = d.status; draw(); },
  csv: downloadCsv,
  more(d) { const key = `app.${d.id}`; opened.has(key) ? opened.delete(key) : opened.add(key); draw(); },
  "add-app": (d, el) => saveRow(el.closest("tr")),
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
  "close-coach": () => $("coach").close(),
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
    if (title && (await op("addTask", { date: shown, task: { title, kind: "build", min: 30 } }))) { drafts.delete("new-task"); draw(); }
  },
  async connect(form) {
    const provider = drafts.get("provider") || meta.provider || "claude";
    const button = form.querySelector(".go");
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
    const message = $("coach-text").value.trim();
    if (!message) return;
    asked = message;
    $("coach-text").value = "";
    if (!(await startAi("chat", { message, date: now })) && $("coach-text") && !$("coach-text").value) $("coach-text").value = message;
    asked = "";
    drawCoach();
  },
};
document.addEventListener("submit", (e) => { e.preventDefault(); FORMS[e.target.dataset.form]?.(e.target); });
$("coach-open").onclick = () => { $("coach").showModal(); drawCoach(); $("coach-text").focus(); };
addEventListener("hashchange", async () => { await saveNow(); draw(); scrollTo(0, 0); });
document.addEventListener("visibilitychange", () => { document.hidden ? saveNow() : refresh(); });

await refresh(true);
tick();
setInterval(tick, 1000);
setInterval(() => { if (!document.hidden && state) refresh(); }, 6000);
