// Every change a person can make. Each one takes the current state and edits it.
import { addDays, isDate, studyDates } from "./dates.js";
import { InputError, httpsUrl, isId, list, need, newId, number, text } from "./clean.js";
import { cleanTask, shiftPlan } from "./plan.js";
import { starterPlan } from "./starter.js";
import { emptyState } from "./store.js";
import { daySummary } from "./summary.js";

export const STATUSES = { done: "done", self: "solved alone", hint: "with a hint", stuck: "stuck" };
export const APP_STATUSES = ["Saved", "Applied", "Messaged", "Referral", "Assessment", "Interview", "Offer", "Rejected"];
const REDO_AFTER = [2, 7, 21];

const day = (value) => {
  if (!isDate(value)) throw new InputError("That date is not valid.");
  return value;
};
const logFor = (state, date) => (state.log[date] ??= { t: {}, r: {}, note: "", min: 0, busy: false });

export function findTask(state, id) {
  if (!isId(id)) return null;
  for (const [date, d] of Object.entries(state.plan?.days || {})) {
    const task = d.tasks.find((t) => t.id === id);
    if (task) return { date, task };
  }
  return null;
}
const mustFind = (state, id) => {
  const found = findTask(state, id);
  if (!found) throw new InputError("That task is no longer in the plan.");
  return found;
};

/** Things solved with help come back after 2, 7 and 21 days until they are solved alone each time. */
function scheduleRedo(state, id, status, date) {
  const stage = state.reviews[id]?.stage ?? -1;
  if (status === "hint" || status === "stuck") state.reviews[id] = { stage: 0, due: addDays(date, REDO_AFTER[0]) };
  else if (status === "self" && stage >= 0) {
    if (stage + 1 < REDO_AFTER.length) state.reviews[id] = { stage: stage + 1, due: addDays(date, REDO_AFTER[stage + 1]) };
    else delete state.reviews[id];
  }
}

export function cleanProfile(raw, now) {
  const start = isDate(raw?.start) ? raw.start : now;
  const deadline = day(raw?.deadline);
  if (deadline <= start) throw new InputError("Choose a deadline after your start date.");
  if (deadline > addDays(start, 730)) throw new InputError("Choose a deadline within two years.");
  const daysOff = [...new Set(list(raw.daysOff, 7).map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
  if (daysOff.length > 6) throw new InputError("Keep at least one study day a week.");
  if (!studyDates(start, 1, daysOff, deadline).length) throw new InputError("There are no study days before your deadline.");
  return {
    name: text(raw.name, 60),
    goal: need(raw.goal, 200, "Write your goal first."),
    kind: ["coding", "web", "other"].includes(raw.kind) ? raw.kind : "other",
    topics: text(raw.topics, 2000),
    level: text(raw.level, 1000),
    known: text(raw.known, 1000),
    weak: text(raw.weak, 1000),
    work: text(raw.work, 2000),
    stage: ["zero", "some", "strong"].includes(raw.stage) ? raw.stage : "zero",
    code: text(raw.code, 40) || "C++",
    jobs: raw.jobs === undefined ? raw.kind !== "other" : raw.jobs === true || raw.jobs === "true",
    reading: number(raw.reading, -2, 2, 0),
    hours: Math.min(14, Math.max(0.5, Number(raw.hours) || 2)),
    style: ["gentle", "steady", "strict"].includes(raw.style) ? raw.style : "steady",
    language: text(raw.language, 40) || "English",
    remind: /^([01]\d|2[0-3]):[0-5]\d$/.test(raw.remind) ? raw.remind : "19:00",
    start, deadline, daysOff,
  };
}

function cleanApp(raw, old) {
  return {
    id: old?.id || newId(),
    company: need(raw.company, 120, "Write the company name."),
    role: text(raw.role, 120),
    where: text(raw.where, 80),
    link: httpsUrl(raw.link),
    status: APP_STATUSES.includes(raw.status) ? raw.status : "Applied",
    date: isDate(raw.date) ? raw.date : "",
    follow: isDate(raw.follow) ? raw.follow : "",
    note: text(raw.note, 1000),
  };
}

export const OPS = {
  // The start date belongs to the roadmap, so new answers alone do not move it.
  profile(state, { profile }, now) {
    state.profile = cleanProfile({ ...profile, start: state.plan ? state.profile.start : now }, now);
  },

  starter(state, _args, now) {
    if (!state.profile) throw new InputError("Answer the questions first.");
    state.profile.start = now;
    Object.assign(state, { ...starterPlan(state.profile), log: {}, reviews: {} });
  },

  mark(state, { id, status, date }, now) {
    const { date: planned, task } = mustFind(state, id);
    if (status && !Object.hasOwn(STATUSES, status)) throw new InputError("Unknown status.");
    const log = logFor(state, planned);
    if (status) log.t[id] = status;
    else delete log.t[id];
    if (task.kind !== "practice") return;
    delete state.reviews[id];
    if (status) scheduleRedo(state, id, status, isDate(date) ? date : now);
  },

  redo(state, { id, status, date }) {
    mustFind(state, id);
    if (!["self", "hint", "stuck"].includes(status)) throw new InputError("Unknown status.");
    (logFor(state, day(date)).r ??= {})[id] = status;
    scheduleRedo(state, id, status, date);
  },

  note(state, { date, note }) { logFor(state, day(date)).note = text(note, 3000); },
  busy(state, { date, busy }) { logFor(state, day(date)).busy = Boolean(busy); },
  minutes(state, { date, min }) {
    const log = logFor(state, day(date));
    log.min = Math.min(1440, (log.min || 0) + number(min, 0, 600, 0));
  },
  close(state, { date }) { Object.assign(logFor(state, day(date)), { closed: true, summary: daySummary(state, date) }); },

  /** "Too easy" and "Too hard" on the Read tab. */
  reading(state, { step }) {
    if (!state.profile) throw new InputError("Answer the questions first.");
    state.profile.reading = number((state.profile.reading || 0) + Math.sign(Number(step) || 0), -2, 2, 0);
  },

  addTask(state, { date, task }) {
    if (!state.plan) throw new InputError("Make a roadmap first.");
    const clean = cleanTask(task);
    if (!clean) throw new InputError("Write what the task is.");
    const target = (state.plan.days[day(date)] ??= { focus: "Your own plan", key: "", tasks: [] });
    if (target.tasks.length >= 15) throw new InputError("That day is already full.");
    target.tasks.push({ ...clean, own: true });
  },
  removeTask(state, { id }) {
    const { date } = mustFind(state, id);
    state.plan.days[date].tasks = state.plan.days[date].tasks.filter((t) => t.id !== id);
    if (!state.plan.days[date].tasks.length) delete state.plan.days[date];
    delete state.lessons[id];
    delete state.reviews[id];
    if (state.log[date]) delete state.log[date].t[id];
  },
  shift(state, _args, now) {
    if (!state.plan) throw new InputError("Make a roadmap first.");
    shiftPlan(state, now);
  },

  answers(state, { id, notes, answers }) {
    const lesson = isId(id) && state.lessons[id];
    if (!lesson) throw new InputError("That lesson no longer exists.");
    lesson.mine = text(notes, 8000);
    lesson.questions.forEach((q, i) => { q.mine = text(answers?.[i], 4000); });
  },

  saveApp(state, { app }) {
    const at = state.apps.findIndex((a) => a.id === app?.id);
    if (at >= 0) state.apps[at] = cleanApp(app, state.apps[at]);
    else if (state.apps.length >= 2000) throw new InputError("The table is full.");
    else state.apps.push(cleanApp(app || {}));
  },
  removeApp(state, { id }) { state.apps = state.apps.filter((a) => a.id !== id); },

  clearChat(state) { state.chat = []; },
  restore(state, { backup }, now) { return { ...cleanBackup(backup, now), rev: state.rev }; },
  startOver(state) { return { ...emptyState(), rev: state.rev, apps: state.apps }; },
};

/** Rebuilds a backup field by field, so an edited file cannot put unexpected data into the app. */
function cleanBackup(raw, now) {
  if (raw?.v !== 1 || !raw.profile) throw new InputError("That file is not a Switchback backup.");
  const state = { ...emptyState(), profile: cleanProfile(raw.profile, now) };
  const entries = (o, ok) => Object.entries(o && typeof o === "object" ? o : {}).filter(([k, v]) => ok(k) && v && typeof v === "object").slice(0, 3000);
  const marks = (o) => Object.fromEntries(Object.entries(o || {}).filter(([k, v]) => isId(k) && Object.hasOwn(STATUSES, v)));
  if (raw.plan) {
    const days = {};
    for (const [date, d] of entries(raw.plan.days, isDate)) {
      const tasks = list(d.tasks, 15).map((t) => {
        const clean = cleanTask(t);
        return clean && { ...clean, id: isId(t.id) ? t.id : clean.id, ...(t.own ? { own: true } : {}) };
      }).filter(Boolean);
      if (tasks.length) days[date] = { focus: text(d.focus, 80), key: text(d.key, 300), tasks };
    }
    state.plan = {
      title: text(raw.plan.title, 200), summary: text(raw.plan.summary, 1000), by: raw.plan.by === "starter" ? "starter" : "ai", days,
      phases: list(raw.plan.phases, 10).filter((p) => isDate(p?.from) && isDate(p?.to)).map((p) => ({ title: text(p.title, 80), why: text(p.why, 400), topics: list(p.topics, 12).map((t) => text(t, 60)), from: p.from, to: p.to })),
      milestones: list(raw.plan.milestones, 12).filter((m) => isDate(m?.date)).map((m) => ({ date: m.date, title: text(m.title, 120), why: text(m.why, 300) })),
    };
  }
  for (const [date, l] of entries(raw.log, isDate)) {
    state.log[date] = { t: marks(l.t), r: marks(l.r), note: text(l.note, 3000), min: number(l.min, 0, 1440, 0), busy: Boolean(l.busy), ...(l.closed ? { closed: true } : {}), ...(l.summary ? { summary: text(l.summary, 3000) } : {}), ...(l.review ? { review: text(l.review, 6000) } : {}) };
  }
  for (const [id, l] of entries(raw.lessons, isId)) {
    state.lessons[id] = { title: text(l.title, 200), read: text(l.read, 20000), points: list(l.points, 12).map((x) => text(x, 400)), mine: text(l.mine, 8000), feedback: text(l.feedback, 6000),
      questions: list(l.questions, 8).map((q) => ({ q: text(q?.q, 600), a: text(q?.a, 1500), mine: text(q?.mine, 4000) })) };
  }
  for (const [id, r] of entries(raw.reviews, isId)) if (isDate(r.due)) state.reviews[id] = { due: r.due, stage: number(r.stage, 0, 2, 0) };
  state.apps = list(raw.apps, 2000).filter((a) => text(a?.company)).map((a) => cleanApp(a));
  state.chat = list(raw.chat, 40).map((m) => ({ who: m?.who === "me" ? "me" : "ai", text: text(m?.text, 12000) }));
  return state;
}

export function applyOp(store, name, args, now) {
  if (!Object.hasOwn(OPS, name)) throw new InputError("Unknown action.");
  return store.update((state) => OPS[name](state, args || {}, now));
}
