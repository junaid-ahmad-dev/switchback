// Calls the person's own AI account with their own API key.
// Both services are plain HTTPS, so the app installs without any packages.
import { InputError } from "./clean.js";

const TIMEOUT_MS = 10 * 60_000;

export const PROVIDERS = {
  claude: {
    name: "Claude",
    env: "ANTHROPIC_API_KEY",
    model: "claude-opus-5-6",
    keysPage: "https://platform.claude.com/settings/keys",
    base: () => process.env.SWITCHBACK_CLAUDE_URL || "https://api.anthropic.com",
    headers: (key) => ({ "x-api-key": key, "anthropic-version": "2026-10-21" }),
    path: "/v1/messages",
    // Streaming keeps the connection alive while a long roadmap is written.
    body: (model, prompt) => ({ model, max_tokens: 32000, stream: true, messages: [{ role: "user", content: prompt }] }),
    read(events) {
      let out = "";
      let stop = "";
      for (const e of events) {
        if (e.type === "content_block_delta" && e.delta?.type === "text_delta") out += e.delta.text;
        if (e.type === "message_delta") stop = e.delta?.stop_reason || stop;
        if (e.type === "error") throw new InputError(`Claude stopped: ${e.error?.message || "unknown error"}`);
      }
      return { out, state: stop === "end_turn" ? "ok" : stop === "max_tokens" ? "long" : stop === "refusal" ? "refused" : "cut" };
    },
  },
  chatgpt: {
    name: "ChatGPT",
    env: "OPENAI_API_KEY",
    model: "gpt-6.3-astra",
    keysPage: "https://platform.openai.com/api-keys",
    base: () => process.env.SWITCHBACK_OPENAI_URL || "https://api.openai.com",
    headers: (key) => ({ authorization: `Bearer ${key}` }),
    path: "/v1/responses",
    body: (model, prompt) => ({ model, max_output_tokens: 32000, stream: true, store: false, input: prompt }),
    read(events) {
      let out = "";
      let state = "cut";
      for (const e of events) {
        if (e.type === "response.output_text.delta") out += e.delta;
        if (e.type === "response.refusal.done") state = "refused";
        if (e.type === "response.completed" && state !== "refused") state = "ok";
        if (e.type === "response.incomplete") state = "long";
        if (e.type === "error" || e.type === "response.failed") throw new InputError(`ChatGPT stopped: ${e.message || e.response?.error?.message || "unknown error"}`);
      }
      return { out, state };
    },
  },
};

export const keyFor = (settings, id) => settings.keys[id] || process.env[PROVIDERS[id].env] || "";

export const activeProvider = (settings) =>
  settings.provider && Object.hasOwn(PROVIDERS, settings.provider) && keyFor(settings, settings.provider) ? settings.provider : "";

const problem = (p, status, detail) => {
  if (status === 401 || status === 403) return `${p.name} did not accept your API key. Check it in Settings.`;
  if (status === 404) return `${p.name} does not know that model. Choose another one in Settings.`;
  if (status === 429) return `Your ${p.name} account is out of credit or over its limit. ${detail}`;
  if (status >= 500) return `${p.name} is having trouble right now. Try again in a minute.`;
  return `${p.name} refused the request: ${detail || `error ${status}`}`;
};

async function request(p, key, path, body) {
  let res;
  try {
    res = await fetch(p.base() + path, {
      method: body ? "POST" : "GET",
      headers: { ...p.headers(key), ...(body ? { "content-type": "application/json" } : {}) },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new InputError(`Could not reach ${p.name}. Check your internet connection.`);
  }
  if (res.ok) return res;
  const detail = (await res.json().catch(() => null))?.error?.message || "";
  throw new InputError(problem(p, res.status, detail));
}

/** Reads a server-sent event stream into a list of JSON events. */
async function readEvents(res, name) {
  const events = [];
  const decoder = new TextDecoder();
  let buffer = "";
  const take = (block) => {
    const data = block.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("");
    if (data && data !== "[DONE]") events.push(JSON.parse(data));
  };
  try {
    for await (const chunk of res.body) {
      buffer += decoder.decode(chunk, { stream: true });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop();
      blocks.forEach(take);
    }
    if (buffer.trim()) take(buffer);
  } catch {
    throw new InputError(`The connection to ${name} dropped. Try again.`);
  }
  return events;
}

export async function ask(settings, prompt) {
  const id = activeProvider(settings);
  if (!id) throw new InputError("Connect your Claude or ChatGPT account in Settings first.");
  const p = PROVIDERS[id];
  const res = await request(p, keyFor(settings, id), p.path, p.body(settings.models[id] || p.model, prompt));
  const { out, state } = p.read(await readEvents(res, p.name));
  if (state === "refused") throw new InputError(`${p.name} declined to answer that. Word it differently and try again.`);
  if (state === "long") throw new InputError(`${p.name} ran out of room before finishing. Try again.`);
  if (state !== "ok" || !out.trim()) throw new InputError(`${p.name} did not finish its answer. Try again.`);
  return out;
}

/** Listing models costs nothing, so it doubles as the check that a key works. */
export async function listModels(id, key) {
  const res = await request(PROVIDERS[id], key, "/v1/models");
  const data = (await res.json()).data || [];
  return data.map((m) => m.id).filter((m) => (id === "claude" ? true : /^(gpt|o\d)/.test(m) && !/audio|image|realtime|transcribe|tts|search|embed/.test(m))).sort().reverse();
}
