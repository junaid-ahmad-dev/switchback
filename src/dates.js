// Dates are plain "YYYY-MM-DD" strings, so they sort and compare as text.
const pad = (n) => String(n).padStart(2, "0");
const toUtc = (iso) => new Date(`${iso}T00:00:00Z`);

export const isDate = (s) =>
  typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(+toUtc(s)) && toUtc(s).toISOString().startsWith(s);

export const today = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export function addDays(iso, n) {
  const d = toUtc(iso);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export const weekday = (iso) => toUtc(iso).getUTCDay();
export const daysBetween = (a, b) => Math.round((toUtc(b) - toUtc(a)) / 864e5);

/** The next `count` study dates from `from` (included), skipping weekly days off. */
export function studyDates(from, count, daysOff = [], until = null) {
  const out = [];
  if (daysOff.length >= 7) return out;
  for (let d = from; out.length < count && (!until || d <= until); d = addDays(d, 1)) {
    if (!daysOff.includes(weekday(d))) out.push(d);
  }
  return out;
}
