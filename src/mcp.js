// Lets the assistant a person already uses (Claude Code, Claude Desktop, Codex or the
// ChatGPT desktop app) work on their plan. The assistant does the thinking under the
// person's own subscription; Switchback only hands out briefs and stores checked results.
// Messages are JSON-RPC, one per line, over stdin and stdout.
import readline from "node:readline";
import { InputError } from "./clean.js";
import { today } from "./dates.js";
import { JOBS, getJob } from "./jobs.js";
import { STATUSES, applyOp } from "./ops.js";
import { openStore } from "./store.js";

const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const jobNames = Object.keys(JOBS).filter((j) => j !== "chat");
const where = {
  job: { type: "string", enum: jobNames, description: "roadmap: the whole plan (replaces the current one). week: the next study days. lesson: teach one task. check: check lesson answers. review: review one day." },
  task_id: { type: "string", description: "Needed for lesson and check. Get it from get_plan." },
  date: { type: "string", description: "YYYY-MM-DD, used by review. Today when left out." },
};
const NO_PROFILE = "The questions are not answered yet. Ask the person to open the Switchback app and fill them in first.";

const TOOLS = {
  get_plan: {
    description: "See the person's goal, today's tasks with their ids and results, and what is waiting to be made. Call this first.",
    inputSchema: { type: "object", properties: {} },
    run(store) {
      const { profile, plan, log, lessons } = store.state();
      if (!profile) return NO_PROFILE;
      const now = today();
      const day = (d) => ({ date: d, focus: plan.days[d].focus, note: log[d]?.note || "", tasks: plan.days[d].tasks.map((t) => ({ id: t.id, kind: t.kind, title: t.title, minutes: t.min, result: STATUSES[log[d]?.t?.[t.id]] || "not done", has_lesson: Boolean(lessons[t.id]) })) });
      const dates = Object.keys(plan?.days || {}).sort();
      const last = dates.at(-1);
      return JSON.stringify({
        today: now, goal: profile.goal, deadline: profile.deadline,
        waiting: !plan ? "No roadmap yet. Use get_brief with job roadmap." : last <= now && last < profile.deadline ? "The planned days have run out. Use get_brief with job week." : "Nothing.",
        recent_and_next_days: dates.filter((d) => d <= now).slice(-3).concat(dates.filter((d) => d > now).slice(0, 2)).map(day),
      }, null, 1);
    },
  },
  get_brief: {
    description: "Get the full instructions for one job. Do the work yourself exactly as the brief says, then send your result with save_result.",
    inputSchema: { type: "object", properties: where, required: ["job"] },
    run: (store, a) => {
      const state = store.state();
      return state.profile ? getJob(a.job).brief(state, { id: a.task_id, date: a.date || today() }, today()) : NO_PROFILE;
    },
  },
  save_result: {
    description: "Save the finished result of a job in the exact format its brief asked for. It then shows in the app. Ask the person before saving a roadmap over an existing one, because that clears their progress.",
    inputSchema: { type: "object", properties: { ...where, result: { type: "string", description: "The finished reply: the JSON text, or plain text for check and review." } }, required: ["job", "result"] },
    run(store, a) {
      const job = getJob(a.job);
      store.update((state) => job.save(state, { id: a.task_id, date: a.date || today() }, a.result, today()));
      return "Saved. It now shows in the Switchback app.";
    },
  },
  mark_task: {
    description: "Record the result of a task after the person says how it went. Use self, hint or stuck for practice, and done for everything else.",
    inputSchema: { type: "object", properties: { task_id: { type: "string" }, status: { type: "string", enum: Object.keys(STATUSES) } }, required: ["task_id", "status"] },
    run(store, a) {
      applyOp(store, "mark", { id: a.task_id, status: a.status, date: today() }, today());
      return "Marked.";
    },
  },
};

export function handle(store, message) {
  const { id, method, params } = message;
  if (id === undefined) return null;
  const ok = (result) => ({ jsonrpc: "2.0", id, result });
  if (method === "initialize") {
    return ok({
      protocolVersion: VERSIONS.includes(params?.protocolVersion) ? params.protocolVersion : VERSIONS[0],
      capabilities: { tools: {} },
      serverInfo: { name: "switchback", version: "0.1.0" },
      instructions: "Switchback is the person's study roadmap. Start with get_plan. To make anything, call get_brief, do the work it describes, then save_result.",
    });
  }
  if (method === "ping") return ok({});
  if (method === "tools/list") return ok({ tools: Object.entries(TOOLS).map(([name, { description, inputSchema }]) => ({ name, description, inputSchema })) });
  if (method === "tools/call") {
    const tool = Object.hasOwn(TOOLS, params?.name) && TOOLS[params.name];
    if (!tool) return { jsonrpc: "2.0", id, error: { code: -32602, message: "Unknown tool" } };
    try {
      return ok({ content: [{ type: "text", text: tool.run(store, params.arguments || {}) }] });
    } catch (error) {
      if (!(error instanceof InputError)) console.error(error);
      return ok({ isError: true, content: [{ type: "text", text: error.message }] });
    }
  }
  return { jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } };
}

export function runMcp(store = openStore()) {
  readline.createInterface({ input: process.stdin }).on("line", (line) => {
    if (!line.trim()) return;
    let reply;
    try {
      reply = handle(store, JSON.parse(line));
    } catch {
      reply = { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } };
    }
    if (reply) process.stdout.write(`${JSON.stringify(reply)}\n`);
  });
}
