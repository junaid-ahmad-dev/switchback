// One JSON file holds everything. The web server and the MCP server are separate
// processes that share it, so each change takes a lock, re-reads the file, and
// replaces it with a rename. A crash can never leave a half-written file.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const emptyState = () => ({
  v: 1, rev: 0, profile: null, plan: null, log: {}, lessons: {}, reviews: {}, apps: [], chat: [],
});

export const emptySettings = () => ({ provider: "", keys: {}, models: {}, phone: false, sessions: [] });

const LOCK_STALE_MS = 10_000;
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export function openStore(dir = process.env.SWITCHBACK_DATA || path.join(os.homedir(), ".switchback")) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const files = { state: path.join(dir, "plan.json"), settings: path.join(dir, "settings.json") };

  const read = (kind) => {
    const base = kind === "state" ? emptyState() : emptySettings();
    let text;
    try {
      text = fs.readFileSync(files[kind], "utf8");
    } catch (error) {
      if (error.code === "ENOENT") return base;
      throw error;
    }
    return { ...base, ...JSON.parse(text) };
  };

  const locked = (kind, work) => {
    const lock = `${files[kind]}.lock`;
    const giveUp = Date.now() + 5000;
    for (;;) {
      try {
        fs.closeSync(fs.openSync(lock, "wx"));
        break;
      } catch (error) {
        // Windows reports EPERM while another process is deleting the lock.
        if (error.code !== "EEXIST" && error.code !== "EPERM") throw error;
        const age = Date.now() - (fs.statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now());
        if (age > LOCK_STALE_MS) fs.rmSync(lock, { force: true });
        else if (Date.now() > giveUp) throw new Error("Your data file is busy. Try again in a moment.");
        else sleep(15);
      }
    }
    try {
      return work();
    } finally {
      fs.rmSync(lock, { force: true });
    }
  };

  /** Runs `change(data)` on the newest data and saves it. Nothing is saved if it throws. */
  const update = (kind, change) =>
    locked(kind, () => {
      const data = read(kind);
      const next = change(data) ?? data;
      if (kind === "state") next.rev = (data.rev || 0) + 1;
      const temp = `${files[kind]}.${process.pid}.tmp`;
      fs.writeFileSync(temp, JSON.stringify(next, null, 1), { mode: 0o600 });
      fs.renameSync(temp, files[kind]);
      return next;
    });

  return {
    dir,
    state: () => read("state"),
    settings: () => read("settings"),
    update: (change) => update("state", change),
    updateSettings: (change) => update("settings", change),
  };
}
