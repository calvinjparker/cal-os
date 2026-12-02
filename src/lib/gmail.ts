import "server-only";
import { cacheLife } from "next/cache";
import { googleAccessToken } from "@/lib/google";

// Read-only Gmail access (scope gmail.readonly): the Toronto newsletters and package tracking.
const SCOPE = "https://www.googleapis.com/auth/gmail.readonly";

// Newsletters land in one Google Group per category; Gmail's list: operator matches both
// the full emails (via each "(Every Email)" child group) and the abridged digests.
export const NEWSLETTER_GROUPS = [
  "cul.ent.newsletters",
  "cul.mus.newsletters",
  "cul.fas.newsletters",
  "leg.acc.newsletters",
  "wel.nut.newsletters",
] as const;
export type NewsletterGroup = (typeof NEWSLETTER_GROUPS)[number];

function newsletterQuery(groups: readonly string[]) {
  return `(${groups.map((g) => `list:${g}.calvinparker.com`).join(" OR ")}) newer_than:3d`;
}

export type Newsletter = { id: string; from: string; subject: string; date: string; text: string };

type Part = { mimeType?: string; body?: { data?: string }; parts?: Part[] };
type Message = { id: string; internalDate?: string; payload?: Part & { headers?: { name: string; value: string }[] } };

function decode(data?: string) {
  return data ? Buffer.from(data, "base64url").toString("utf8") : "";
}

function findPart(part: Part | undefined, mime: string): string {
  if (!part) return "";
  if (part.mimeType === mime && part.body?.data) return decode(part.body.data);
  for (const p of part.parts ?? []) {
    const found = findPart(p, mime);
    if (found) return found;
  }
  return "";
}

// Good-enough HTML → text: keep link targets (event pages), drop tags and styling.
export function htmlToText(html: string) {
  return html
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<a\s[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, text: string) => `${text} (${href})`)
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#39;|&rsquo;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

async function gmail<T>(token: string, path: string): Promise<T> {
  const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Gmail ${res.status}: ${(await res.text()).slice(0, 150)}`);
  return (await res.json()) as T;
}

export type Email = Newsletter & { internalDate: number };

// Any Gmail search, newest first: plain text (or HTML flattened to text), capped at maxChars.
export async function searchEmails(query: string, max = 15, maxChars = 15000): Promise<Email[]> {
  const token = await googleAccessToken(SCOPE);
  const list = await gmail<{ messages?: { id: string }[] }>(
    token,
    `messages?maxResults=${max}&q=${encodeURIComponent(query)}`,
  );
  // Fetch in batches of 20 so a big search doesn't trip Gmail's per-user rate limit.
  const ids = (list.messages ?? []).map((m) => m.id);
  const messages: Message[] = [];
  for (let i = 0; i < ids.length; i += 20) {
    messages.push(...(await Promise.all(ids.slice(i, i + 20).map((id) => gmail<Message>(token, `messages/${id}?format=full`)))));
  }
  return messages.map((m) => {
    const header = (name: string) => m.payload?.headers?.find((h) => h.name.toLowerCase() === name)?.value ?? "";
    const plain = findPart(m.payload, "text/plain");
    const text = plain.length > 500 ? plain : htmlToText(findPart(m.payload, "text/html")) || plain;
    return {
      id: m.id,
      from: header("from"),
      subject: header("subject"),
      date: header("date"),
      internalDate: Number(m.internalDate ?? 0),
      text: text.slice(0, maxChars),
    };
  });
}

export async function recentNewsletters(
  groups: readonly string[] = NEWSLETTER_GROUPS,
  maxChars = 15000,
): Promise<Newsletter[]> {
  "use cache: remote";
  cacheLife({ stale: 600, revalidate: 1800, expire: 86_400 });
  const emails = await searchEmails(newsletterQuery(groups), 15, maxChars);
  return emails.map(({ id, from, subject, date, text }) => ({ id, from, subject, date, text }));
}
