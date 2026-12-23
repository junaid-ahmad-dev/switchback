// The day's report without an AI: plain facts from what was marked, and what comes next.
import { addDays } from "./dates.js";

export function daySummary(state, date) {
  const day = state.plan?.days[date];
  const log = state.log[date] || {};
  const tasks = day?.tasks || [];
  const status = (t) => log.t?.[t.id];
  const done = tasks.filter(status);
  const lines = [];
  if (tasks.length) lines.push(done.length === tasks.length ? `You finished all ${tasks.length} tasks${log.min ? `, with ${log.min} focused minutes` : ""}.` : `You finished ${done.length} of ${tasks.length} tasks${log.min ? `, with ${log.min} focused minutes` : ""}.`);
  const alone = tasks.filter((t) => status(t) === "self").map((t) => t.title);
  if (alone.length) lines.push(`Solved alone: ${alone.join(", ")}.`);
  const help = tasks.filter((t) => ["hint", "stuck"].includes(status(t)));
  if (help.length) lines.push(`Needed help: ${help.map((t) => t.title).join(", ")}. ${help.length > 1 ? "They come" : "It comes"} back in 2 days, so you can solve ${help.length > 1 ? "them" : "it"} from a blank page.`);
  const missed = tasks.filter((t) => !status(t) && t.kind === "practice").map((t) => t.title);
  if (missed.length && done.length) lines.push(`Still open: ${missed.join(", ")}. Do ${missed.length > 1 ? "these" : "this"} on your next contest or test day.`);
  if (!done.length) lines.push("Nothing is marked today. Tomorrow, do only the first step. Missing one day is fine. Never miss two in a row.");
  const next = Object.keys(state.plan?.days || {}).filter((d) => d > date).sort()[0];
  if (next) lines.push(`${next === addDays(date, 1) ? "Tomorrow" : "Next study day"}: ${state.plan.days[next].focus}. Start with "${state.plan.days[next].tasks[0]?.title}".`);
  return lines.join("\n\n");
}
