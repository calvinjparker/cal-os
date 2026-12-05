import { Suspense } from "react";
import { connection } from "next/server";
import { BottomNav } from "@/components/BottomNav";
import { TicketLines } from "@/components/TicketLines";
import { AppHeader } from "@/components/AppHeader";
import { getTodaySchedule, type TodaySchedule } from "@/lib/today";
import { whatToWear } from "@/lib/wear";
import { getWeather } from "@/lib/weather";
import { getIntake } from "@/lib/keep";
import { getPicks, hasPicks } from "@/lib/picks";
import { dateLabel, torontoDay, torontoTime } from "@/lib/time";
import { getPackages, hasPackages, type Package } from "@/lib/shipping";
import { Drawing, SvgDefs } from "@/components/Drawing";
import { availableItems, getWardrobe } from "@/lib/wardrobe";
import { hasOutfitPicker, pickOutfit } from "@/lib/outfit";
import type { Outing, WearAdvice } from "@/lib/wear";
import { wearItems } from "@/app/closet/actions";
import { captureIntake } from "@/app/intake/actions";
import Link from "next/link";

export default function Today() {
  return (
    <div className="flex flex-1 flex-col pb-[96px]">
      <AppHeader />

      <main className="mx-auto flex w-full max-w-md flex-col gap-4 px-4 pt-5">
        <Suspense fallback={<TodaySkeleton />}>
          <TodayContent />
        </Suspense>
        <Suspense fallback={hasPackages() ? <PackagesLoading /> : null}>
          <PackagesPanel />
        </Suspense>
        <Suspense fallback={null}>
          <WorthALookPanel />
        </Suspense>
        <Suspense fallback={null}>
          <IntakePanel />
        </Suspense>
      </main>

      <BottomNav active="/" />
    </div>
  );
}

// Everything that comes from the calendars, rendered from a single fetch.
async function TodayContent() {
  await connection(); // render per request: "now" changes
  const [day, weather] = await Promise.all([getTodaySchedule(), getWeather()]);
  const wear = weather ? whatToWear(weather.hours, day.outings, new Date()) : null;
  return (
    <>
      {wear && (
        <Suspense fallback={<WearCard wear={wear} />}>
          <WearWithOutfit wear={wear} outings={day.outings} />
        </Suspense>
      )}
      <OrderTicket day={day} />
      <RoomsPanel day={day} />
      <NextUpTile day={day} />
    </>
  );
}

// The weather advice plus an actual outfit from the closet (or what you've logged as worn today).
async function WearWithOutfit({ wear, outings }: { wear: WearAdvice; outings: Outing[] }) {
  const day = torontoDay(new Date());
  const wardrobe = await getWardrobe(day);
  if (wardrobe.error || wardrobe.items.length === 0) return <WearCard wear={wear} />;
  const byId = new Map(wardrobe.items.map((i) => [i.id, i]));

  if (wardrobe.wornToday.length > 0) {
    const worn = wardrobe.wornToday.map((id) => byId.get(id)).filter((i) => i !== undefined);
    return (
      <WearCard wear={wear}>
        <SvgDefs html={wardrobe.svgDefs} />
        <OutfitStrip items={worn} />
        <p className="text-sm">
          You wore this today. <Link href="/closet" className="underline decoration-tile-edge underline-offset-2">Change it in Closet</Link>
        </p>
      </WearCard>
    );
  }

  if (!hasOutfitPicker()) return <WearCard wear={wear} />;
  let pick: Awaited<ReturnType<typeof pickOutfit>> | null = null;
  let failed: string | null = null;
  try {
    pick = await pickOutfit(day, availableItems(wardrobe.items), wear, outings);
  } catch (e) {
    failed = e instanceof Error ? e.message : "failed";
  }
  const items = (pick?.ids ?? []).map((id) => byId.get(id)).filter((i) => i !== undefined);
  return (
    <WearCard wear={wear}>
      {failed && <p className="font-type text-[11px] text-stamp">Couldn&apos;t pick an outfit: {failed}</p>}
      {items.length > 0 && (
        <>
          <SvgDefs html={wardrobe.svgDefs} />
          <OutfitStrip items={items} />
          {pick?.why && <p className="text-sm">{pick.why}</p>}
          <div className="flex items-center justify-between gap-2">
            <form action={wearItems}>
              {items.map((i) => (
                <input key={i.id} type="hidden" name="item" value={i.id} />
              ))}
              <button className="keycap-dark px-3 py-2 font-label text-[11px] tracking-[0.14em] uppercase">I wore this</button>
            </form>
            <Link href="/closet" className="font-type text-[12px] underline decoration-tile-edge underline-offset-2">
              Wore something else
            </Link>
          </div>
        </>
      )}
    </WearCard>
  );
}

function OutfitStrip({ items }: { items: { id: number; name: string; svg: string | null }[] }) {
  return (
    <ul className="grid grid-cols-4 gap-2">
      {items.map((i) => (
        <li key={i.id} className="flex flex-col items-center gap-0.5 text-center">
          <Drawing svg={i.svg} className="w-full" />
          <span className="font-type text-[10px] leading-tight">{i.name}</span>
        </li>
      ))}
    </ul>
  );
}

function WearCard({ wear, children }: { wear: WearAdvice; children?: React.ReactNode }) {
  return (
    <section aria-labelledby="wear-heading" className="keycap flex flex-col gap-1.5 p-3.5">
      <div className="flex items-baseline justify-between">
        <h2 id="wear-heading" className="font-label text-[12px] font-semibold tracking-[0.18em] text-oxblood uppercase">What to wear</h2>
        <span className="font-type text-[11px] text-ink-muted">{wear.window}</span>
      </div>
      <span className="font-slab text-xl leading-tight font-bold">{wear.headline}</span>
      <ul className="flex flex-col gap-0.5 text-sm">
        {wear.items.map((item) => (
          <li key={item}>· {item}</li>
        ))}
      </ul>
      {children}
    </section>
  );
}

function OrderTicket({ day }: { day: TodaySchedule }) {
  return (
    <section aria-labelledby="order-heading" className="ticket -rotate-[0.6deg] flex flex-col gap-2.5 px-[18px] pt-5 pb-4">
      <span aria-hidden="true" className="absolute -top-[9px] left-1/2 -ml-[34px] h-[18px] w-[68px] rotate-2 bg-[#d6c496]/75" />
      <div className="flex items-center justify-between">
        <h2 id="order-heading" className="font-slab text-[30px] leading-none font-bold">Today&apos;s order</h2>
        {day.lines.length > 0 && (
          <span className="rotate-[4deg] border-[1.5px] border-stamp px-1.5 py-0.5 font-type text-[11px] font-bold text-stamp">
            {day.upCount} OF {day.lines.length} UP
          </span>
        )}
      </div>
      <div className="border-t-[1.5px] border-dashed border-ink" />
      {day.lines.length === 0 ? (
        <p className="font-type text-sm text-ink-muted">Nothing on the calendar today.</p>
      ) : (
        <TicketLines lines={day.lines} />
      )}
      {day.errors.length > 0 && (
        <p className="font-type text-[11px] text-stamp">Couldn&apos;t load: {day.errors.join(", ")}</p>
      )}
    </section>
  );
}

// Who's in each rental room, from the CALENDAR_ICS_STR_ROOM_* calendars.
function RoomsPanel({ day }: { day: TodaySchedule }) {
  if (day.rooms.length === 0) return null;
  return (
    <section aria-labelledby="rooms-heading" className="flex flex-col gap-2.5">
      <h2 id="rooms-heading" className="font-label text-[13px] font-semibold tracking-[0.18em] text-oxblood uppercase">Rooms</h2>
      {day.rooms.map((r) => (
        <div key={r.room} className="keycap flex flex-col gap-1.5 p-3.5">
          <div className="flex items-center justify-between">
            <span className="font-label text-[12px] tracking-[0.16em] uppercase">{r.room}</span>
            <span
              role="img"
              aria-label={r.current ? "Occupied" : "Empty"}
              className={`size-2.5 rounded-full ${r.current ? "pilot" : "bg-[#b9b6ae] shadow-[inset_0_1px_1px_rgb(0_0_0/0.3)]"}`}
            />
          </div>
          {r.current ? (
            <>
              <span className="font-slab text-lg leading-tight font-bold">{r.current.guest}</span>
              <StayDates checkIn={r.current.checkIn} checkOut={r.current.checkOut} />
            </>
          ) : (
            <span className="font-slab text-lg leading-tight font-bold text-ink-faint">Empty</span>
          )}
          {r.next && (
            <div className="mt-1 border-t border-dashed border-tile-edge pt-1.5">
              <span className="font-type text-[11px] text-ink-muted">NEXT: </span>
              <span className="text-sm font-medium">{r.next.guest}</span>
              <StayDates checkIn={r.next.checkIn} checkOut={r.next.checkOut} />
            </div>
          )}
          {!r.current && !r.next && <span className="font-type text-[11px] text-ink-muted">Nothing booked</span>}
        </div>
      ))}
    </section>
  );
}

function StayDates({ checkIn, checkOut }: { checkIn: string; checkOut: string }) {
  return (
    <div className="flex flex-wrap gap-x-3 font-type text-[12px] text-ink-muted">
      <span>IN {checkIn}</span>
      <span>OUT {checkOut}</span>
    </div>
  );
}

function NextUpTile({ day }: { day: TodaySchedule }) {
  return (
    <div className="keycap-dark flex items-center gap-3 p-3">
      <svg aria-hidden="true" width="46" height="46" viewBox="0 0 46 46">
        <circle cx="23" cy="23" r="21" fill="#f4efe3" stroke="#8e8b84" strokeWidth="2" />
        <path d="M8 31 A 17 17 0 1 1 38 31" fill="none" stroke="#d8cbb3" strokeWidth="4" />
        <path d="M8 31 A 17 17 0 0 1 22 6" fill="none" stroke="#a63a2b" strokeWidth="4" />
        <line x1="23" y1="23" x2="20" y2="10" stroke="#231c16" strokeWidth="2" strokeLinecap="round" />
        <circle cx="23" cy="23" r="2.5" fill="#231c16" />
      </svg>
      <div className="flex min-w-0 flex-col">
        <span className="font-type text-[10px] text-[#c9b994]">{day.nextUp ? "NEXT UP IN" : "NEXT UP"}</span>
        <span className="font-slab text-xl font-bold">{day.nextUp ? day.nextUp.in : "Done for today"}</span>
        {day.nextUp && <span className="truncate font-type text-[11px] text-[#c9b994]">{day.nextUp.title}</span>}
      </div>
    </div>
  );
}

// Packages on the way, from order and shipping emails (Amazon digest + any retailer or carrier).
async function PackagesPanel() {
  await connection();
  if (!hasPackages()) return null;
  const { packages, error, asOf } = await getPackages();
  if (packages.length === 0 && !error) return null;
  const today = torontoDay(new Date());
  const coming = packages.filter((p) => p.status !== "delivered").length;
  return (
    <section aria-labelledby="packages-heading" className="keycap flex flex-col gap-2 p-3.5">
      <div className="flex items-baseline justify-between">
        <h2 id="packages-heading" className="font-label text-[12px] font-semibold tracking-[0.18em] text-oxblood uppercase">Packages</h2>
        <span className="font-type text-[11px] text-ink-muted">
          {packages.length > 0 ? `${coming} on the way · ` : ""}as of {torontoTime(new Date(asOf))}
        </span>
      </div>
      {error && <p className="font-type text-[11px] text-stamp">Couldn&apos;t read shipping emails: {error}</p>}
      <ul className="flex flex-col gap-2.5">
        {packages.slice(0, 8).map((p, i) => (
          <li key={i} className="flex flex-col gap-0.5 border-b border-dashed border-tile-edge pb-2 last:border-0 last:pb-0">
            <div className="flex items-baseline justify-between gap-2">
              <a href={p.link} target="_blank" rel="noreferrer" className={`font-slab text-[16px] leading-tight font-bold underline decoration-tile-edge underline-offset-2 ${p.status === "delivered" ? "text-ink-muted" : ""}`}>
                {p.item}
              </a>
              <PackageTag p={p} today={today} />
            </div>
            <span className="font-type text-[12px] text-ink-muted">
              {[...new Set([p.retailer, p.carrier, p.etaText || (p.status === "delivered" ? "" : p.eta ? dateLabel(p.eta) : "")])].filter(Boolean).join(" · ")}
            </span>
          </li>
        ))}
        {packages.length > 8 && <li className="font-type text-[11px] text-ink-muted">+ {packages.length - 8} more</li>}
      </ul>
    </section>
  );
}

function PackagesLoading() {
  return (
    <section aria-label="Loading packages" className="keycap flex flex-col gap-2 p-3.5">
      <h2 className="font-label text-[12px] font-semibold tracking-[0.18em] text-oxblood uppercase">Packages</h2>
      <p className="font-type text-[12px] text-ink-muted">Checking shipping emails…</p>
    </section>
  );
}

function PackageTag({ p, today }: { p: Package; today: string }) {
  const arrivingToday = p.eta === today && (p.status === "shipped" || p.status === "out_for_delivery");
  const label =
    p.status === "out_for_delivery" ? "OUT FOR DELIVERY"
    : arrivingToday ? "TODAY"
    : p.status === "problem" ? "PROBLEM"
    : p.status === "delayed" ? "DELAYED"
    : p.status === "shipped" ? "SHIPPED"
    : p.status === "ordered" ? "ORDERED"
    : "DELIVERED";
  const loud = p.status === "out_for_delivery" || p.status === "problem" || p.status === "delayed" || arrivingToday;
  return (
    <span className={`shrink-0 font-type text-[10px] font-bold ${loud ? "rotate-[3deg] border-[1.5px] border-stamp px-1 text-stamp" : "text-ink-muted"}`}>
      {label}
    </span>
  );
}

// Toronto events Claude picked from the newsletters (refreshed daily).
async function WorthALookPanel() {
  await connection();
  if (!hasPicks()) return null;
  const { sections } = await getPicks(torontoDay(new Date()));
  const shown = sections.filter((s) => s.picks.length > 0 || s.error);
  if (shown.length === 0) return null;
  return (
    <section aria-labelledby="picks-heading" className="ticket flex flex-col gap-3 px-[18px] pt-4 pb-4">
      <h2 id="picks-heading" className="font-label text-[12px] font-semibold tracking-[0.18em] text-oxblood uppercase">Worth a look</h2>
      {shown.map((s) => (
        <div key={s.key} className="flex flex-col gap-2">
          <h3 className="font-label text-[11px] font-semibold tracking-[0.14em] text-ink-muted uppercase">{s.label}</h3>
          {s.error && <p className="font-type text-[11px] text-stamp">Couldn&apos;t read these: {s.error}</p>}
          <ul className="flex flex-col gap-3">
            {s.picks.map((p, i) => (
              <li key={i} className="flex flex-col gap-0.5 border-b border-dashed border-tile-edge pb-2.5 last:border-0 last:pb-0">
                <div className="flex items-baseline justify-between gap-2">
                  {p.link ? (
                    <a href={p.link} target="_blank" rel="noreferrer" className="font-slab text-[17px] leading-tight font-bold underline decoration-tile-edge underline-offset-2">
                      {p.title}
                    </a>
                  ) : (
                    <span className="font-slab text-[17px] leading-tight font-bold">{p.title}</span>
                  )}
                  <span className={`shrink-0 font-type text-[10px] font-bold ${p.free === "conflict" ? "text-stamp" : "text-ink-muted"}`}>
                    {p.free === "free" ? "FREE THEN" : p.free === "conflict" ? "CONFLICT" : ""}
                  </span>
                </div>
                {(p.when || p.where) && (
                  <span className="font-type text-[12px] text-ink-muted">{[p.when, p.where].filter(Boolean).join(" · ")}</span>
                )}
                <span className="text-sm">{p.why}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

// Open items on the GTD intake list in Google Keep (read-only: the Keep API can't edit notes).
async function IntakePanel() {
  await connection();
  const { intake, error } = await getIntake();
  if (!intake && !error) return null;
  const open = intake?.items.filter((i) => !i.checked) ?? [];
  return (
    <section aria-labelledby="intake-heading" className="keycap flex flex-col gap-2 p-3.5">
      <div className="flex items-baseline justify-between">
        <h2 id="intake-heading" className="font-label text-[12px] font-semibold tracking-[0.18em] text-oxblood uppercase">Intake</h2>
        <a href="https://keep.google.com/" className="font-type text-[11px] text-ink-muted underline">
          {intake ? `${open.length} open · edit in Keep` : "Keep"}
        </a>
      </div>
      <form action={captureIntake} className="flex gap-2">
        <input
          name="text"
          required
          maxLength={500}
          autoComplete="off"
          placeholder="Capture a thought…"
          aria-label="Add to intake"
          className="min-w-0 flex-1 rounded-sm border border-tile-edge bg-white/70 px-2 py-1.5 text-sm"
        />
        <button className="keycap-dark px-3 py-1.5 font-label text-[11px] tracking-[0.14em] uppercase">Add</button>
      </form>
      {error && <p className="font-type text-[11px] text-stamp">Couldn&apos;t load Keep: {error}</p>}
      {intake && intake.captures.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm">
          {intake.captures.map((c) => (
            <li key={c.name}>
              · {c.text} <span className="font-type text-[10px] text-ink-muted">NEW</span>
            </li>
          ))}
        </ul>
      )}
      {intake && open.length === 0 && intake.captures.length === 0 && <p className="font-type text-sm text-ink-muted">Inbox zero.</p>}
      {open.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm">
          {open.slice(0, 8).map((i, n) => (
            <li key={n}>· {i.text}</li>
          ))}
          {open.length > 8 && <li className="font-type text-[11px] text-ink-muted">+ {open.length - 8} more</li>}
        </ul>
      )}
    </section>
  );
}

function TodaySkeleton() {
  return (
    <section aria-label="Loading today" className="ticket -rotate-[0.6deg] flex flex-col gap-3 px-[18px] pt-5 pb-4">
      <div className="h-7 w-48 bg-tag" />
      <div className="border-t-[1.5px] border-dashed border-ink" />
      <div className="h-4 w-full bg-tag" />
      <div className="h-4 w-5/6 bg-tag" />
    </section>
  );
}
