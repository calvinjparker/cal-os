import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { googleAccessToken, hasGoogle } from "@/lib/google";

// Google Keep via the official Keep API (Workspace only). A service account with
// domain-wide delegation acts as Calvin. Its JSON key lives in GOOGLE_KEEP_SA_KEY;
// it is only ever read here, on the server.
//
// The Keep API can list, read and create notes, but cannot edit an existing note.

const SCOPE = "https://www.googleapis.com/auth/keep";
const INTAKE_TITLE = "To Do Intake";

// Quick capture: the Keep API can't add items to an existing note, so each capture from
// cal-os becomes its own small note with this title. The hourly "cal-os warm-up" scheduled
// task on GM1 moves them into the intake list (in the Keep web app) and trashes them.
export const CAPTURE_TITLE = "cal-os capture";

export type IntakeItem = { text: string; checked: boolean };
export type Capture = { name: string; text: string; created: string | null };
export type Intake = { title: string; items: IntakeItem[]; updated: string | null; captures: Capture[] };

type KeepText = { text?: string };
type KeepListItem = { text?: KeepText; checked?: boolean; childListItems?: KeepListItem[] };
type KeepNote = {
  name: string;
  title?: string;
  createTime?: string;
  updateTime?: string;
  trashed?: boolean;
  body?: { text?: KeepText; list?: { listItems?: KeepListItem[] } };
};

export function hasKeep() {
  return hasGoogle();
}

async function accessToken() {
  return googleAccessToken(SCOPE);
}

async function listNotes(token: string): Promise<KeepNote[]> {
  const notes: KeepNote[] = [];
  let pageToken = "";
  for (let page = 0; page < 10; page++) {
    const url = new URL("https://keep.googleapis.com/v1/notes");
    url.searchParams.set("pageSize", "100");
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const res = await fetch(url, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error(`Keep list failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
    const data = (await res.json()) as { notes?: KeepNote[]; nextPageToken?: string };
    notes.push(...(data.notes ?? []));
    if (!data.nextPageToken) break;
    pageToken = data.nextPageToken;
  }
  return notes;
}

function flatten(items: KeepListItem[] = []): IntakeItem[] {
  return items.flatMap((i) => [
    { text: i.text?.text?.trim() ?? "", checked: Boolean(i.checked) },
    ...flatten(i.childListItems),
  ]).filter((i) => i.text);
}

// The GTD intake list ("CALV | PER | ADM | To Do Intake (Getting Things Done)"), cached 5 min.
export async function getIntake(): Promise<{ intake: Intake | null; error: string | null }> {
  "use cache: remote";
  cacheLife({ stale: 60, revalidate: 300, expire: 86_400 });
  cacheTag("keep");
  if (!hasKeep()) return { intake: null, error: null };
  try {
    const notes = await listNotes(await accessToken());
    const note = notes.find((n) => !n.trashed && n.title?.includes(INTAKE_TITLE));
    if (!note) return { intake: null, error: `No Keep note titled "${INTAKE_TITLE}"` };
    const items = note.body?.list
      ? flatten(note.body.list.listItems)
      : (note.body?.text?.text ?? "").split("\n").map((t) => ({ text: t.trim(), checked: false })).filter((i) => i.text);
    const captures = notes
      .filter((n) => !n.trashed && n.title === CAPTURE_TITLE && n.body?.text?.text?.trim())
      .map((n) => ({ name: n.name, text: n.body!.text!.text!.trim(), created: n.createTime ?? null }))
      .sort((a, b) => (a.created ?? "").localeCompare(b.created ?? ""));
    return { intake: { title: note.title ?? INTAKE_TITLE, items, updated: note.updateTime ?? null, captures }, error: null };
  } catch (e) {
    return { intake: null, error: e instanceof Error ? e.message : "Keep failed" };
  }
}

// Save one quick-capture thought as its own Keep note (see CAPTURE_TITLE).
export async function addCapture(text: string) {
  const res = await fetch("https://keep.googleapis.com/v1/notes", {
    method: "POST",
    headers: { authorization: `Bearer ${await accessToken()}`, "content-type": "application/json" },
    body: JSON.stringify({ title: CAPTURE_TITLE, body: { text: { text } } }),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Keep create failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
}
