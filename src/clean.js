// Everything from a form, a file or an AI passes through here before it is stored.
export class InputError extends Error {}

export const text = (value, max = 300) =>
  (typeof value === "string" || typeof value === "number" ? String(value) : "").replace(/\0/g, "").trim().slice(0, max);

export const need = (value, max, message) => {
  const t = text(value, max);
  if (!t) throw new InputError(message);
  return t;
};

export const number = (value, min, max, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) && value !== "" && value !== null ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
};

export const list = (value, max) => (Array.isArray(value) ? value.slice(0, max) : []);

export const httpsUrl = (value) => {
  try {
    const url = new URL(text(value, 600));
    return url.protocol === "https:" ? url.href : "";
  } catch {
    return "";
  }
};

// Ids become object keys, so names like "__proto__" must not get through.
export const isId = (value) => typeof value === "string" && /^[a-z0-9][a-z0-9-]{0,60}$/.test(value) && value !== "constructor";

let counter = 0;
export const newId = () => `x${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
