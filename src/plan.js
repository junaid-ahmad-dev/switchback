import { addDays, daysBetween, isDate, studyDates } from "./dates.js";
import { InputError, httpsUrl, list, newId, number, text } from "./clean.js";

export const KINDS = ["learn", "practice", "work", "build", "dev", "cs", "design", "maths", "story", "mock", "contest", "test", "review", "apply"];

export function cleanTask(raw) {
  const title = text(raw?.title, 200);
  if (!title) return null;
  return {
    id: newId(),
    kind: KINDS.includes(raw.kind) ? raw.kind : "learn",
    title,
    why: text(raw.why, 400),
    min: number(raw.min, 5, 300, 30),
    topic: text(raw.topic, 60),
    url: httpsUrl(raw.url),
    find: text(raw.find, 120),
  };
}

export const cleanLesson = (raw, title) => ({
  title: text(raw.title, 200) || title,
  read: text(raw.read, 20000),
  points: list(raw.points, 8).map((x) => text(x, 400)).filter(Boolean),
  questions: list(raw.questions, 6).map((q) => ({ q: text(q?.q, 600), a: text(q?.a, 1500), mine: "" })).filter((q) => q.q),
  mine: "",
  feedback: "",
});

const cleanDay = (raw) => ({
  focus: text(raw?.focus, 80) || "Study day",
  key: text(raw?.key, 300),
  tasks: list(raw?.tasks, 8).map(cleanTask).filter(Boolean),
});

/** Puts days that have an order but no dates onto the next free study dates. */
export function placeDays(rawDays, dates) {
  const days = {};
  const ready = list(rawDays, 800).map(cleanDay).filter((day) => day.tasks.length);
  ready.slice(0, dates.length).forEach((day, i) => { days[dates[i]] = day; });
  return days;
}

/** Turns "3 weeks, then 2 weeks" into real dates that fill the time up to the deadline. */
export function placePhases(rawPhases, start, deadline) {
  const phases = list(rawPhases, 10)
    .map((p) => ({ title: text(p?.title, 80), why: text(p?.why, 400), topics: list(p?.topics, 12).map((t) => text(t, 60)).filter(Boolean), weeks: number(p?.weeks, 1, 104, 1) }))
    .filter((p) => p.title);
  if (!phases.length) throw new InputError("The roadmap has no phases.");
  const span = Math.max(phases.length, daysBetween(start, deadline) + 1);
  const total = phases.reduce((sum, p) => sum + p.weeks, 0);
  let done = 0;
  let from = start;
  return phases.map(({ weeks, ...phase }, i) => {
    done += weeks;
    const left = phases.length - 1 - i;
    let to = addDays(start, Math.min(span - 1 - left, Math.max(i, Math.round((done / total) * span) - 1)));
    if (to < from) to = from;
    const placed = { ...phase, from, to };
    from = addDays(to, 1);
    return placed;
  });
}

export function placeMilestones(raw, start, deadline) {
  return list(raw, 12)
    .map((m) => {
      const date = isDate(m?.date) ? m.date : addDays(start, number(m?.week, 1, 104, 1) * 7 - 1);
      return { date: date > deadline ? deadline : date < start ? start : date, title: text(m?.title, 120), why: text(m?.why, 300) };
    })
    .filter((m) => m.title)
    .sort((a, b) => a.date.localeCompare(b.date));
}

export const wasTouched = (log) => Boolean(log && (Object.keys(log.t || {}).length || log.closed));

/** Moves every untouched day so the plan continues from `now`, in the same order. */
export function shiftPlan(state, now) {
  const { days } = state.plan;
  const waiting = Object.keys(days).filter((d) => !wasTouched(state.log[d])).sort();
  if (!waiting.some((d) => d < now)) return 0;
  const taken = new Set(Object.keys(days).filter((d) => wasTouched(state.log[d])));
  const free = studyDates(now, waiting.length + taken.size, state.profile.daysOff).filter((d) => !taken.has(d));
  const moved = waiting.map((d) => days[d]);
  for (const d of waiting) delete days[d];
  moved.forEach((day, i) => { days[free[i]] = day; });
  return daysBetween(waiting[waiting.length - 1], free[waiting.length - 1]);
}
