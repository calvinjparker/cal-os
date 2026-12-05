import "server-only";
import { googleAccessToken } from "@/lib/google";

// Dated to-dos go on Calvin's GQueues calendars in Google Calendar: GQueues turns an
// event added to one of its calendars into a task with that date. Needs the
// calendar.events scope on the cal-os-keep service account (domain-wide delegation).

const SCOPE = "https://www.googleapis.com/auth/calendar.events";

export const GQUEUES_LISTS = [
  { key: "per", label: "CALV | PER", id: "c_j4ahqvmgqbp4sg9r2qb61hiqe4@group.calendar.google.com" },
  { key: "cul", label: "CALV | CUL", id: "c_i9a7s7vm22ultblj6crsapd5b8@group.calendar.google.com" },
  { key: "wel", label: "CALV | WEL", id: "c_e75d169f4bdv23tt6rkn899784@group.calendar.google.com" },
  { key: "leg", label: "CALV | LEG", id: "c_6ngbmprvhtgp22lf64ap2orbuo@group.calendar.google.com" },
  { key: "com", label: "CALV | COM", id: "c_8p33n0gjrovddko0ggvu8fv7hc@group.calendar.google.com" },
  { key: "emp", label: "CALV | EMP", id: "c_co9h65a0l11gih287qm11uok7g@group.calendar.google.com" },
  { key: "aca", label: "CALV | ACA", id: "c_93mls711j4ljv1ehamlitodvn0@group.calendar.google.com" },
  { key: "bus", label: "CALV | BUS", id: "c_vaqsbufkt6gk1u39uuvdje8h58@group.calendar.google.com" },
] as const;

function nextDay(ymd: string) {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

// "HH:MM" plus 30 minutes, capped at 23:59 the same day.
function plus30(hm: string) {
  const [h, m] = hm.split(":").map(Number);
  const mins = Math.min(h * 60 + m + 30, 23 * 60 + 59);
  return `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
}

// date: "YYYY-MM-DD"; time: "HH:MM" (24h) or "" for an all-day task.
export async function addDatedTodo(listKey: string, text: string, date: string, time: string) {
  const list = GQUEUES_LISTS.find((l) => l.key === listKey) ?? GQUEUES_LISTS[0];
  const tz = "America/Toronto";
  const event = time
    ? {
        summary: text,
        start: { dateTime: `${date}T${time}:00`, timeZone: tz },
        end: { dateTime: `${date}T${plus30(time)}:00`, timeZone: tz },
      }
    : { summary: text, start: { date }, end: { date: nextDay(date) } };
  const res = await fetch(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(list.id)}/events`, {
    method: "POST",
    headers: { authorization: `Bearer ${await googleAccessToken(SCOPE)}`, "content-type": "application/json" },
    body: JSON.stringify(event),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Calendar ${res.status}: ${(await res.text()).slice(0, 150)}`);
  return list.label;
}
