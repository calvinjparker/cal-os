"use server";

import { updateTag } from "next/cache";
import { addCapture } from "@/lib/keep";
import { addDatedTodo } from "@/lib/gqueues";
import { dateLabel } from "@/lib/time";

// Quick capture from Today. proxy.ts already limits every request (server actions
// included) to signed-in, allowlisted users.
//   no date  -> Keep intake (as its own "cal-os capture" note, filed hourly by GM1)
//   date     -> event on the chosen GQueues calendar, which GQueues turns into a dated task

export type CaptureState = { ok: boolean; message: string } | null;

export async function captureIntake(_prev: CaptureState, formData: FormData): Promise<CaptureState> {
  const text = String(formData.get("text") ?? "").trim().slice(0, 500);
  const date = String(formData.get("date") ?? "");
  const time = String(formData.get("time") ?? "");
  const list = String(formData.get("list") ?? "per");
  if (!text) return null;
  try {
    if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      const label = await addDatedTodo(list, text, date, /^\d{2}:\d{2}$/.test(time) ? time : "");
      return { ok: true, message: `Added to ${label} GQueues for ${dateLabel(date)}${time ? ` at ${to12h(time)}` : ""}.` };
    }
    await addCapture(text);
    updateTag("keep"); // show it on the next render instead of the 5-minute cached list
    return { ok: true, message: "Added to intake." };
  } catch (e) {
    return { ok: false, message: `Couldn't save: ${e instanceof Error ? e.message : "failed"}` };
  }
}

function to12h(hm: string) {
  const [h, m] = hm.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}
