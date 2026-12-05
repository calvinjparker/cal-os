"use server";

import { updateTag } from "next/cache";
import { addCapture } from "@/lib/keep";

// Quick capture from Today. proxy.ts already limits every request (server actions
// included) to signed-in, allowlisted users.
export async function captureIntake(formData: FormData) {
  const text = String(formData.get("text") ?? "").trim().slice(0, 500);
  if (!text) return;
  await addCapture(text);
  updateTag("keep"); // show it on the next render instead of the 5-minute cached list
}
