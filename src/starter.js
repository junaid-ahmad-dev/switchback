// The roadmap for people without an AI. It is built from a full study track and fitted
// to the person's answers: dates, hours, days off, level, known and weak topics.
import { addDays, daysBetween, studyDates, weekday } from "./dates.js";
import { LESSONS, teachBack } from "./lessons.js";
import { cleanLesson, placeDays, placeMilestones, placePhases } from "./plan.js";
import { InputError } from "./clean.js";
import * as coding from "./track-coding.js";
import * as web from "./track-web.js";

const OTHER_PHASES = [["Learn the base", "Understand every topic once"], ["Go deeper", "The harder half, and what you missed"], ["Finish strong", "Timed practice and your weak spots"]];

export const splitTopics = (s) => [...new Set(String(s || "").split(/[,;\n]/).map((t) => t.trim()).filter(Boolean))].slice(0, 60);

const leetcode = (title) => `https://leetcode.com/problems/${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}/`;
function codingProblem(entry) {
  const at = entry.indexOf("@");
  if (at < 0) return { title: entry, url: leetcode(entry) };
  const target = entry.slice(at + 1);
  return { title: entry.slice(0, at), url: target.startsWith("https://") ? target : `https://leetcode.com/problems/${target}/` };
}

function trackFor(profile) {
  if (profile.kind === "coding") return { phases: coding.PHASES, entries: coding.DAYS.map((d) => ({ ...d, problems: d.problems.map(codingProblem) })) };
  if (profile.kind === "web") return { phases: web.PHASES, entries: web.DAYS.map((d) => ({ ...d, problems: d.problems.map((title) => ({ title })) })) };
  const topics = splitTopics(profile.topics);
  if (!topics.length) throw new InputError("List your topics, separated by commas, so the roadmap has something to plan.");
  const keys = ["Close the book and explain it out loud. The gaps you hear are what to study next.", "Ten minutes of recall beats an hour of rereading.", "Do the hard exercise first, while you are fresh.", "Mix old topics into today. Forgetting a little, then recalling, is what makes it stay."];
  return {
    phases: OTHER_PHASES,
    entries: topics.map((topic, i) => ({
      phase: Math.min(2, Math.floor((i / topics.length) * 3)), topic, key: keys[i % keys.length], lectures: [],
      problems: [{ title: `${topic}: solve or write 5 exercises without notes` }, { title: `${topic}: do one hard exercise with a timer` }],
      second: { kind: "review", title: "Recall yesterday's topic on one page, from memory" },
    })),
  };
}

/** "arrays" matches the topic "Arrays", and "graph" matches "Graphs, BFS and DFS". */
const matches = (topic, names) => names.some((n) => {
  const a = topic.toLowerCase();
  const b = n.toLowerCase().replace(/s$/, "");
  return b.length > 1 && (b.length < 4 ? new RegExp(`\\b${b.replace(/[^a-z0-9]/g, ".")}\\b`).test(a) : a.includes(b)) || (/dynamic prog/.test(b) && topic === "DP") || (/binary search tree/.test(b) && topic === "BST");
});

const revisionDay = (phase) => ({ phase, topic: "Revision", revise: true, lectures: [], problems: [], key: "What you can do from a blank page is what you know.", second: { kind: "review", title: "Read your notes from the last days and add what is missing" } });

/** Makes the list of days exactly as long as the time available. */
function fit(entries, count, weak) {
  // A weak topic gets a second day with the same material, solved again from nothing.
  let list = entries.flatMap((e) => (matches(e.topic, weak) ? [e, { ...e, again: true, lectures: [] }] : [e]));
  if (list.length > count) {
    // Too little time: repeats go first, then days are thinned evenly across the whole track.
    if (list.length - list.filter((e) => e.again).length >= count) list = list.filter((e) => !e.again);
    if (list.length > count) {
      if (count === 1) return [list[0]];
      return Array.from({ length: count }, (_, i) => list[Math.round((i * (list.length - 1)) / (count - 1))]);
    }
  }
  // Plenty of time: one problem a day in place of two, so nothing is rushed.
  if (count >= list.length * 1.7) {
    list = list.flatMap((e) => (e.problems.length > 1
      ? [{ ...e, problems: e.problems.slice(0, 1) }, { ...e, lectures: [], problems: e.problems.slice(1), second: null }]
      : [e]));
  }
  // Whatever is left becomes revision, spread evenly.
  const spare = count - list.length;
  const out = [];
  let added = 0;
  list.forEach((e, i) => {
    out.push(e);
    const due = Math.floor(((i + 1) * spare) / list.length);
    for (; added < due; added++) out.push(revisionDay(e.phase));
  });
  return out;
}

/** LeetCode's weekly contest starts at 02:30 UTC on Sunday, which is Saturday evening in some places. */
export function contestTime(date) {
  for (const day of [date, addDays(date, 1), addDays(date, -1)]) {
    const start = new Date(`${day}T02:30:00Z`);
    if (start.getUTCDay() !== 0) continue;
    const local = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, "0")}-${String(start.getDate()).padStart(2, "0")}`;
    if (local === date) return start.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  }
  return "";
}

export function starterPlan(profile) {
  const { start, deadline, daysOff, hours, kind, stage, jobs } = profile;
  const track = trackFor(profile);
  const known = splitTopics(profile.known);
  const weak = splitTopics(profile.weak);

  // Known topics are skipped, unless that would leave nothing to study.
  let entries = track.entries.filter((e) => !matches(e.topic, known) || matches(e.topic, weak));
  if (!entries.length) entries = track.entries;
  if (stage === "strong" && kind !== "other") entries = entries.filter((e, i) => e.phase > 0 || matches(e.topic, weak) || i % 3 === 0);

  const dates = studyDates(start, 730, daysOff, deadline);
  if (!dates.length) throw new InputError("There are no study days before your deadline. Change the deadline or your days off.");

  // One day a week is for a contest or a test. Never the first day.
  const isTestDay = (d, i) => i > 0 && (kind === "coding" ? Boolean(contestTime(d)) : i % 7 === 6);
  const testDays = new Set(dates.filter(isTestDay));
  const normal = dates.filter((d) => !testDays.has(d));
  const fitted = fit(entries, normal.length, weak);
  const byDate = new Map(normal.map((d, i) => [d, fitted[i]]));

  // Hours decide how much of the day's full shape fits.
  const small = hours < 1;
  const medium = hours < 2;
  const big = hours >= 4;
  const each = small ? 25 : medium ? 30 : 40;
  const lessonEvery = Math.max(1, Math.floor(normal.length / (kind === "other" ? Math.max(1, normal.length / 2) : LESSONS.length)));

  // Applications start once there is something to show, about a fifth of the way in.
  const applyFrom = jobs ? normal[Math.min(normal.length - 1, Math.floor(normal.length * 0.2))] : "";
  const seconds = fitted.map((e) => e.second).filter(Boolean);
  const past = [];
  const lessons = [];
  let lessonNo = 0;
  let testNo = 0;

  const dayFor = (date, index) => {
    if (testDays.has(date)) return testDay(date);
    const e = byDate.get(date);
    const n = normal.indexOf(date);
    const tasks = [];
    if (!small || !e.revise) {
      for (const k of e.lectures) {
        const [id, title] = coding.LECTURES[k];
        const beginner = [3, 4, 6, 7, 8, 13].includes(k);
        if (beginner && stage !== "zero") continue;
        if ([3, 6, 127].includes(k) && !/^c\+\+$/i.test(profile.code)) continue;
        tasks.push({ kind: "learn", title, url: `https://www.youtube.com/watch?v=${id}`, why: `Video ${k} in the Striver A2Z playlist`, min: each, topic: e.topic });
      }
      if (kind !== "coding" && !e.revise && !e.again) tasks.push({ kind: "learn", title: `${e.topic}: ${stage === "zero" ? "learn it from the beginning" : "study the parts you are unsure of"}`, find: `${e.topic} ${kind === "web" ? "tutorial" : "explained"}`, min: each, topic: e.topic });
    }
    const problems = e.revise ? pickRevision(past, medium ? 1 : 2) : e.problems.slice(0, medium ? 1 : 2);
    for (const p of problems) tasks.push({ kind: "practice", ...p, title: e.again && !/ again$/.test(p.title) ? `${p.title}, again` : p.title, min: each, topic: e.revise ? p.topic : e.topic });
    if (!e.revise) for (const p of e.problems) if (!past.some((x) => x.title === p.title)) past.push({ ...p, topic: e.topic });

    if (!small) {
      if (kind === "other" ? !e.revise && n % lessonEvery === 0 : n % lessonEvery === 0 && lessonNo < LESSONS.length) {
        const lesson = kind === "other" ? teachBack(e.topic) : LESSONS[lessonNo++];
        lessons.push([date, lesson]);
        tasks.push({ kind: "work", title: lesson.title, min: each, topic: kind === "other" ? "Explaining" : "Your own work" });
      }
      const blocks = [e.second || (e.revise ? null : seconds[(n * 7) % seconds.length]), big ? seconds[(n * 11 + 3) % seconds.length] : null].filter(Boolean);
      const seen = new Set();
      for (const b of blocks) {
        const block = !jobs && ["story", "mock"].includes(b.kind) ? { kind: "review", title: "Redo one problem from last week from a blank page" } : b;
        if (!seen.has(block.title)) tasks.push({ ...block, min: medium ? 25 : 45, topic: block.kind });
        seen.add(block.title);
      }
    }
    if (applyFrom && date >= applyFrom && date !== deadline) {
      const two = date >= normal[Math.floor(normal.length * 0.7)] && !medium;
      tasks.push({ kind: "apply", title: `Send ${two ? "2 good applications" : "1 good application"} or referral ${two ? "messages" : "message"}`, min: 20, topic: "Applications" });
    }
    return { focus: e.topic, key: e.key, tasks: tasks.length ? tasks : [{ kind: "review", title: "Read your notes and redo your weakest problem", min: each, topic: "Review" }], index };
  };

  function testDay(date) {
    testNo++;
    const share = testNo / testDays.size;
    if (kind === "coding") {
      const aim = share < 0.25 ? "solve the first problem. Ignore the rating" : share < 0.6 ? "aim for 2 problems, then solve the one you missed" : "aim for 2 or 3 problems, then solve the one you missed";
      const tasks = [{ kind: "contest", title: `LeetCode Weekly Contest, ${contestTime(date)}: ${aim}`, url: "https://leetcode.com/contest/", min: 90, topic: "Contest" }];
      if (share >= 0.45) tasks.push({ kind: "contest", title: "Codeforces Div 3 or Div 4, if one is on this week", url: "https://codeforces.com/contests", min: 120, topic: "Contest" });
      tasks.push({ kind: "review", title: jobs && share > 0.3 ? "Review the week, then message 3 people for referrals" : "Write 3 lines about the week: what worked, what got you stuck", min: 20, topic: "Review" });
      return { focus: "Contest day", key: "One problem is a win. You go to get used to the clock.", tasks };
    }
    return { focus: "Test day", key: "What you can do without notes is what you know.", tasks: [
      { kind: "test", title: kind === "web" ? "Rebuild one thing from this week from an empty file, with a timer" : "Give yourself a timed test on this week's topics", min: medium ? 40 : 90, topic: "Test" },
      { kind: "review", title: "Write 3 lines about the week: what worked, what got you stuck", min: 15, topic: "Review" },
    ] };
  }

  const days = placeDays(dates.map(dayFor), dates);
  const written = {};
  for (const [date, lesson] of lessons) {
    const task = days[date].tasks.find((t) => t.kind === "work");
    if (task) written[task.id] = cleanLesson(lesson, task.title);
  }

  // Each phase begins on the day its first topic does.
  const starts = [];
  normal.forEach((d) => { const p = byDate.get(d).phase; if (!starts.some((s) => s.phase === p) && (!starts.length || p > starts.at(-1).phase)) starts.push({ phase: p, from: d }); });
  if (starts.length) starts[0].from = start;
  const phases = starts.map((s, i) => ({
    title: track.phases[s.phase][0], why: track.phases[s.phase][1], from: s.from,
    to: i + 1 < starts.length ? addDays(starts[i + 1].from, -1) : deadline,
    topics: [...new Set(normal.map((d) => byDate.get(d)).filter((e) => e.phase === s.phase && !e.revise).map((e) => e.topic))].slice(0, 12),
  }));

  return {
    plan: {
      title: profile.goal,
      summary: `${dates.length} study days, about ${hours} hour${hours === 1 ? "" : "s"} each. ${known.length && entries.length < track.entries.length ? "Topics you already know are left out. " : ""}${weak.length ? "Topics you find hard come twice when there is time." : ""}`.trim(),
      phases: phases.length ? phases : placePhases([{ title: "The plan", weeks: 1 }], start, deadline),
      milestones: placeMilestones(milestones(), start, deadline),
      days, by: "starter",
    },
    lessons: written,
  };

  function milestones() {
    const tests = [...testDays];
    const at = (share) => normal[Math.min(normal.length - 1, Math.floor(normal.length * share))];
    const after = (test) => { const i = normal.findLastIndex((d) => test(byDate.get(d))); return i >= 0 ? normal[Math.min(normal.length - 1, i + 1)] : ""; };
    const out = [];
    const add = (date, title, why) => { if (date) out.push({ date, title, why }); };
    if (kind === "coding") {
      add(tests[0], "First LeetCode contest", "One problem is a win. You go to get used to the clock.");
      add(applyFrom, "Start applying", "Your projects are the proof, so you do not wait for DSA to be finished.");
      add(tests.find((d) => d > (after((e) => /^Binary search/.test(e.topic)) || at(0.3))), "A LeetCode contest every week", "Arrays, hashing and binary search are done, so 2 of 4 problems is a fair target.");
      add(tests[Math.ceil(tests.length * 0.45) - 1] > tests[0] ? tests[Math.ceil(tests.length * 0.45) - 1] : "", "Codeforces Div 4 and Div 3", "Give one whenever it is scheduled.");
      if (jobs) add(after((e) => /^Graphs/.test(e.topic)), "Apply to DSA-heavy companies", "Trees, heaps and graphs are covered by now.");
      add(phases.find((p) => p.title === "Revision and mocks")?.from, "Mock interviews", "Mixed problems with the topic hidden.");
    } else {
      add(tests[0], "First timed test", "Compare every later one with this.");
      add(applyFrom, "Start applying", "Your projects are the proof. You do not wait until you feel ready.");
      if (daysBetween(start, deadline) > 20) add(at(0.5), "Halfway check", "Redo the first week's test. It should feel easy now.");
      if (kind === "web") add(after((e) => e.topic === "Publishing"), "Something a friend can open", "A link you can send.");
    }
    add(deadline, profile.goal, "The day you planned for.");
    return out;
  }
}

/** Older problems, chosen so that the same one does not come back right away. */
function pickRevision(past, count) {
  if (!past.length) return [];
  const out = [];
  for (let i = 0; i < Math.min(count, past.length); i++) {
    const p = past.shift();
    past.push(p);
    out.push({ ...p, title: `${p.title}, again` });
  }
  return out;
}
