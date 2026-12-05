import "server-only";
import { cacheLife } from "next/cache";
import { NEWSLETTER_GROUPS, searchEmails, type Email } from "@/lib/gmail";
import { askClaude, hasPicks } from "@/lib/picks";
import { torontoDate, torontoDay } from "@/lib/time";

// Packages: Claude reads the last two weeks of order and shipping emails (Amazon's
// Google Group digest plus any retailer or carrier, whichever address it went to)
// and keeps one line per package with its latest status.

export type PackageStatus = "ordered" | "shipped" | "out_for_delivery" | "delivered" | "delayed" | "problem";

export type Package = {
  retailer: string;
  item: string;
  status: PackageStatus;
  eta: string | null; // "YYYY-MM-DD" when the emails give a delivery date
  etaText: string; // e.g. "Thu Dec 3, by 8:00 PM", or ""
  carrier: string;
  link: string; // tracking page if the email had one, otherwise the email in Gmail
  updated: string; // "YYYY-MM-DD" of the latest email about it
  updatedAt?: string; // ISO time that latest email arrived (for delivery alerts)
  shipTo?: string; // "Name – City" when the email says, e.g. "Cathy – Saanichton, British Columbia"
};

export type Packages = { packages: Package[]; emails: number; error: string | null; asOf: string };

// Amazon mails this group. Calvin gets it as an abridged digest (topic titles only); since
// Dec 2026 the nested group col.cpcp.leg.acc.amazon.daily also delivers every email in full.
// The list: search matches both. Once full copies exist, digests from then on are skipped.
const AMAZON_GROUP = "col.cpcp.leg.acc.amazon";
const AMAZON_ORDERS = "https://www.amazon.ca/gp/css/order-history";

const CARRIERS = [
  "ups.com", "fedex.com", "purolator.com", "canadapost.ca", "canadapost-postescanada.ca", "dhl.com",
  "intelcom.ca", "narvar.com", "narvarnotify.com", "aftership.com", "route.com", "shopify.com", "shopifyemail.com",
];

const SUBJECT_WORDS = [
  "ship", "ships", "shipped", "shipping", "shipment", "deliver", "delivered", "delivery", '"on its way"', '"on the way"',
  "tracking", "track", "package", "parcel", "arriving", "arrives", '"look out"', '"your order"', '"order confirmed"',
  '"order confirmation"',
];

// Wide on purpose: retailers mail whichever alias you gave them. Claude drops the noise (promos etc.).
const QUERY = [
  "newer_than:14d -in:sent -in:chats",
  `(list:${AMAZON_GROUP}.calvinparker.com OR from:(${CARRIERS.join(" OR ")}) OR subject:(${SUBJECT_WORDS.join(" OR ")}))`,
  ...NEWSLETTER_GROUPS.map((g) => `-list:${g}.calvinparker.com`),
].join(" ");

const TRACKING_URL = /track|ups\.com|fedex|canadapost|purolator|dhl|intelcom|narvar|aftership|route\.com|amazon\.ca\/(gp\/your-account\/ship|progress-tracker)/i;

export function hasPackages() {
  return hasPicks(); // Gmail via the Google service account, plus ANTHROPIC_API_KEY
}

export function gmailLink(id: string) {
  return `https://mail.google.com/mail/?authuser=calvin@calvinparker.com#all/${id}`;
}

// Amazon digest → one line per topic: "Shipped: “Whitmor 6536-300-GREY...” (Dec 02 08:46AM)".
function amazonDigest(text: string) {
  const topics = [...text.replace(/\r/g, "").matchAll(/Topic: (.+)\nUrl: \S+[\s\S]*?Date: ([^\n]+)/g)].map((m) => `- ${m[1].trim()} (${m[2].trim()})`);
  return topics.length ? `Amazon.ca updates (from the digest; item names are cut off):\n${topics.join("\n")}` : "";
}

// Keep tracking links, drop every other URL (unsubscribe, images, marketing), so the useful part fits.
function slim(text: string) {
  return text
    .replace(/\(?https?:\/\/[^\s)>\]]+\)?/g, (url) => (TRACKING_URL.test(url) ? url : ""))
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim()
    .slice(0, 1800);
}

type Prepared = { id: string; at: number; when: string; from: string; subject: string; body: string };

function prepare(e: Email): Prepared | null {
  const isDigest = e.subject.includes(`${AMAZON_GROUP}@`);
  // Returns and refunds only matter as "this one's done": the subject is enough.
  const finished = /\b(refund|return|drop-off|cancel)/i.test(e.subject);
  const body = isDigest ? amazonDigest(e.text) : finished ? "(return/refund notice)" : slim(e.text);
  if (!body) return null;
  const when = e.internalDate ? `${torontoDay(new Date(e.internalDate))}` : e.date;
  const from = isDigest || e.from.includes(`${AMAZON_GROUP}@`) ? "Amazon.ca" : e.from;
  return { id: e.id, at: e.internalDate, when, from, subject: isDigest ? "Amazon order updates" : e.subject, body };
}

// Filtering by date happens per request (tidy), so "today" is always today even when the
// emails and Claude's reading of them come from the cache.
export async function getPackages(): Promise<Packages> {
  const loaded = await loadPackages();
  return { ...loaded, packages: tidy(loaded.packages) };
}

// Cached at most 30 minutes: an open after a quiet spell waits for fresh email instead of
// showing an old list. Claude itself only re-runs when the set of emails changes (extract).
async function loadPackages(): Promise<Packages> {
  "use cache: remote";
  cacheLife({ stale: 60, revalidate: 600, expire: 1800 });
  const asOf = new Date().toISOString();
  if (!hasPackages()) return { packages: [], emails: 0, error: null, asOf };
  try {
    const emails = await searchEmails(QUERY, 100, 20000);
    const isDigest = (e: Email) => e.subject.includes(`${AMAZON_GROUP}@`);
    const fullAmazon = emails.filter((e) => !isDigest(e) && e.from.includes(`${AMAZON_GROUP}@`));
    const fullSince = fullAmazon.length ? Math.min(...fullAmazon.map((e) => e.internalDate)) : Infinity;
    const prepared = emails
      .filter((e) => !isDigest(e) || e.internalDate < fullSince) // digests only cover the time before full copies
      .sort((a, b) => a.internalDate - b.internalDate) // oldest first, so later emails win
      .map(prepare)
      .filter((p) => p !== null);
    if (prepared.length === 0) return { packages: [], emails: 0, error: null, asOf };
    const result = await extract(torontoDay(new Date()), prepared);
    if ("error" in result) return { packages: [], emails: prepared.length, error: result.error, asOf };
    return { packages: result.packages, emails: prepared.length, error: null, asOf };
  } catch (e) {
    return { packages: [], emails: 0, error: e instanceof Error ? e.message : "failed", asOf };
  }
}

type Raw = Omit<Package, "link"> & { link: string | null; source: number };

// Cached on the emails themselves: Claude only runs again when a new one arrives (or the day changes).
// Errors come back as values (thrown errors are hidden in production once they cross a cache
// boundary) and are only cached for a minute.
async function extract(day: string, emails: Prepared[]): Promise<{ packages: Package[] } | { error: string }> {
  "use cache: remote";
  try {
    const packages = await runExtract(day, emails);
    cacheLife({ stale: 3600, revalidate: 6 * 3600, expire: 3 * 86_400 });
    return { packages };
  } catch (e) {
    cacheLife({ stale: 30, revalidate: 60, expire: 120 });
    return { error: e instanceof Error ? e.message : "Claude failed" };
  }
}

async function runExtract(day: string, emails: Prepared[]): Promise<Package[]> {
  const prompt = `Today is ${torontoDate(new Date())} (${day}), Toronto. Below are Calvin's order and shipping emails from the last 14 days, oldest first. Some will be noise.

Build his package tracker: one entry per order or shipment he's waiting on (or that just arrived), with its LATEST status.

Rules:
- Only physical goods. The Amazon account is shared with family (e.g. Cathy, Bob, Shannon), so record who each package ships to when the email shows it (e.g. "Cathy – Saanichton, British Columbia") in shipTo; otherwise "". Skip marketing and promos ("free shipping today"), newsletters, restaurant or food-delivery orders (e.g. Domino's), digital deliveries (e-gift cards, downloads), reservations and tickets.
- Amazon may appear both as digest lines (item names cut off with "...") and as full emails; treat them as the same source.
- Merge every email about the same order or package into one entry: match on order number, tracking number, or the same item from the same retailer. For Amazon, "Ordered: X" then "Shipped: X" then "Delivered: X" is one entry; Amazon item names are cut off with "..." so match on the visible start.
- A carrier email (UPS, FedEx, Canada Post, Purolator...) that clearly belongs to a retailer order (same tracking number or order number) is merged into it. If you can't tell which order it belongs to, keep it as its own entry with the carrier as "retailer" and "Package" as item (add the sender's name if the email says who shipped it).
- Skip finished business: completed returns, refunds and cancelled orders, anything delivered more than 2 days before today, and Amazon packages whose expected date is before today (Amazon doesn't email deliveries, so those have arrived). Keep each entry's fields short.
- status: ordered (confirmed, not yet shipped; "about to ship" and "started on your order" count as ordered), shipped (in transit), out_for_delivery, delivered, delayed (new later date or exception), problem (returned, lost, needs action, failed delivery).
- eta: the expected delivery date as YYYY-MM-DD ONLY if an email states it (resolve "tomorrow" against that email's date); otherwise null. etaText: short and human, 12-hour times, e.g. "Thu Dec 3, by 8:00 PM", "Tomorrow", or "" if unknown. For delivered, eta is the delivery date if known.
- item: short and plain (e.g. "WD Red 8TB hard drive", "Glasses"), from the emails only. retailer: the store (e.g. "Amazon", "Costco", "Warby Parker").
- carrier: if named, else "".
- link: a tracking URL copied exactly from the emails if there is one for this package, else null. Never make one up.
- updated: the YYYY-MM-DD of the latest email about it. source: the number of that latest email.
- Never invent dates, numbers, items or links.

Reply with only a JSON array, no other text:
[{"retailer": "...", "item": "...", "status": "...", "eta": "YYYY-MM-DD or null", "etaText": "...", "carrier": "...", "link": "https://... or null", "updated": "YYYY-MM-DD", "shipTo": "...", "source": 1}]

${emails.map((e, i) => `=== Email ${i + 1} — ${e.when} — from ${e.from} — ${e.subject}\n${e.body}`).join("\n\n")}`;

  const text = await askClaude(prompt, 32000, 240_000);
  let raw: Raw[];
  try {
    raw = JSON.parse(text.slice(text.indexOf("["), text.lastIndexOf("]") + 1)) as Raw[];
  } catch {
    throw new Error(`Couldn't parse Claude's reply: ${text.slice(0, 120)}…${text.slice(-80)}`);
  }
  const allText = emails.map((e) => e.body).join("\n");
  return raw.map(({ source, link, ...p }) => {
    const email = emails[source - 1];
    const realLink = link && allText.includes(link) ? link : null; // only links that were really in the emails
    const fallback = p.retailer.toLowerCase().includes("amazon") ? AMAZON_ORDERS : email ? gmailLink(email.id) : AMAZON_ORDERS;
    const updatedAt = email?.at ? new Date(email.at).toISOString() : undefined;
    return { ...p, eta: p.eta || null, link: realLink ?? fallback, updatedAt };
  });
}

const ORDER: Record<PackageStatus, number> = { out_for_delivery: 0, problem: 1, delayed: 2, shipped: 3, ordered: 4, delivered: 5 };

const daysAgo = (n: number) => torontoDay(new Date(Date.now() - n * 86_400_000));

// What's still worth showing, soonest first. Runs per request.
// - Packages shipping to someone else (family on the shared Amazon account) are dropped.
// - Deliveries drop off after 2 days.
// - Amazon doesn't email deliveries: an Amazon package is treated as arrived once its
//   expected date has passed, or 2 days after shipping when no date was given.
// - Other carriers do email deliveries, so they get 2 days' grace past the expected date.
// - Anything else with no news for 10 days is stale.
function tidy(packages: Package[]) {
  const today = torontoDay(new Date());
  return packages
    .filter((p) => !p.shipTo || /calvin|toronto/i.test(p.shipTo))
    .filter((p) => {
      const amazon = /amazon/i.test(p.retailer);
      if (p.status === "delivered") return (p.eta ?? p.updated) >= daysAgo(2);
      if (p.status === "ordered" || p.status === "problem") return p.updated >= daysAgo(10);
      if (p.eta) return p.eta >= (amazon ? today : daysAgo(2));
      return p.updated >= (amazon ? daysAgo(2) : daysAgo(10));
    })
    .sort((a, b) => ORDER[a.status] - ORDER[b.status] || (a.eta ?? "9999").localeCompare(b.eta ?? "9999") || b.updated.localeCompare(a.updated));
}

// Packages whose latest news (out for delivery, delivered, delayed, a problem) arrived within
// the last `minutes`. The hourly warm-up scheduled task pushes these to Calvin's phone.
const ALERT: PackageStatus[] = ["out_for_delivery", "delivered", "delayed", "problem"];
export function recentAlerts(packages: Package[], minutes = 70): Package[] {
  const since = Date.now() - minutes * 60_000;
  return packages.filter((p) => ALERT.includes(p.status) && p.updatedAt && Date.parse(p.updatedAt) >= since);
}
