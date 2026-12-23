// A calendar file gives phones a real daily reminder without a push service.
import { addDays } from "./dates.js";

const escape = (s) => s.replace(/\\/g, "\\\\").replace(/([,;])/g, "\\$1").replace(/\r?\n/g, "\\n");
const compact = (iso) => iso.replaceAll("-", "");

// The format allows 75 bytes a line. Longer lines continue after a space.
const fold = (line) => {
  const out = [];
  let part = "";
  let size = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch);
    if (size + n > 74) { out.push(part); part = " "; size = 1; }
    part += ch;
    size += n;
  }
  return [...out, part].join("\r\n");
};

export function calendarFile({ profile, plan }) {
  const names = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
  const studyDays = [0, 1, 2, 3, 4, 5, 6].filter((d) => !profile.daysOff.includes(d));
  let first = profile.start;
  while (!studyDays.includes(new Date(`${first}T00:00:00Z`).getUTCDay())) first = addDays(first, 1);
  const time = `${profile.remind.replace(":", "")}00`;
  const stamp = `${compact(profile.start)}T000000Z`;
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Switchback//EN",
    "BEGIN:VEVENT", "UID:daily@switchback", `DTSTAMP:${stamp}`,
    `DTSTART:${compact(first)}T${time}`, "DURATION:PT30M",
    `RRULE:FREQ=WEEKLY;BYDAY=${studyDays.map((d) => names[d]).join(",")};UNTIL=${compact(profile.deadline)}T235959`,
    `SUMMARY:${escape(`Study: ${profile.goal}`)}`, "DESCRIPTION:Open Switchback and do the first step.",
    "BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:Time to study", "TRIGGER:PT0M", "END:VALARM", "END:VEVENT",
    ...(plan?.milestones || []).flatMap((m, i) => [
      "BEGIN:VEVENT", `UID:milestone-${i}@switchback`, `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${compact(m.date)}`, `SUMMARY:${escape(`Milestone: ${m.title}`)}`, `DESCRIPTION:${escape(m.why)}`, "END:VEVENT",
    ]),
    "END:VCALENDAR",
  ];
  return `${lines.map(fold).join("\r\n")}\r\n`;
}
