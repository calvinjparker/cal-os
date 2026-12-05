import { connection } from "next/server";
import { getIntake, hasKeep } from "@/lib/keep";
import { getCalendarEvents, hasCalendars } from "@/lib/calendar";
import { recentNewsletters } from "@/lib/gmail";
import { getPicks } from "@/lib/picks";
import { getPackages, recentAlerts } from "@/lib/shipping";
import { torontoDay } from "@/lib/time";

// Signed-in only (proxy.ts guards /api). Reports whether each integration works,
// never the secrets themselves.
export async function GET() {
  await connection();
  const [anthropic, keep, calendar, gmail] = await Promise.all([checkAnthropic(), checkKeep(), checkCalendar(), checkGmail()]);
  const [p, pk] = await Promise.all([getPicks(torontoDay(new Date())), getPackages()]);
  const packages = {
    ok: !pk.error,
    error: pk.error,
    emails: pk.emails,
    packages: pk.packages.map((x) => `${x.status}: ${x.item} (${x.retailer}${x.etaText ? `, ${x.etaText}` : ""})`),
    // Changed to out for delivery / delivered / delayed / problem in the last 70 minutes.
    alerts: recentAlerts(pk.packages).map((x) => ({
      status: x.status,
      item: x.item,
      retailer: x.retailer,
      when: x.etaText,
      link: x.link,
    })),
  };
  const picks = p.sections.map((s) => ({
    section: s.label,
    ok: !s.error,
    error: s.error,
    newsletters: s.newsletters,
    picks: s.picks.map((x) => `${x.title} — ${x.when}`),
  }));
  return Response.json({ anthropic, keep, calendar, gmail, picks, packages, checkedAt: new Date().toISOString() });
}

async function checkAnthropic() {
  if (!process.env.ANTHROPIC_API_KEY) return { ok: false, error: "ANTHROPIC_API_KEY not set" };
  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        authorization: `Bearer ${process.env.ANTHROPIC_API_KEY}`,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({ model: "claude-haiku-5-5", max_tokens: 5, messages: [{ role: "user", content: "Reply with: ok" }] }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}: ${(await res.text()).slice(0, 200)}` };
    const data = (await res.json()) as { model?: string };
    return { ok: true, model: data.model };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "failed" };
  }
}

async function checkKeep() {
  if (!hasKeep()) return { ok: false, error: "GOOGLE_KEEP_SA_KEY not set" };
  const { intake, error } = await getIntake();
  if (error) return { ok: false, error };
  return {
    ok: true,
    openItems: intake?.items.filter((i) => !i.checked).length ?? 0,
    // Quick captures waiting to be moved into the intake list (by the GM1 warm-up task).
    captures: (intake?.captures ?? []).map((c) => c.text),
  };
}

async function checkCalendar() {
  if (!hasCalendars()) return { ok: false, error: "no CALENDAR_ICS_* feeds" };
  const { events, errors } = await getCalendarEvents();
  return { ok: errors.length === 0, events: events.length, errors };
}

async function checkGmail() {
  if (!hasKeep()) return { ok: false, error: "GOOGLE_KEEP_SA_KEY not set" };
  try {
    const n = await recentNewsletters(undefined, 200);
    return { ok: true, newsletters: n.length, subjects: n.slice(0, 5).map((x) => x.subject) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "failed" };
  }
}
