"use client";

// Client component only so the form can show "Added to …" after saving (useActionState).
import { useActionState } from "react";
import { captureIntake, type CaptureState } from "@/app/intake/actions";

type List = { key: string; label: string };

export function CaptureForm({ lists }: { lists: List[] }) {
  const [state, action, pending] = useActionState<CaptureState, FormData>(captureIntake, null);
  return (
    <form action={action} className="flex flex-col gap-1.5">
      <div className="flex gap-2">
        <input
          name="text"
          required
          maxLength={500}
          autoComplete="off"
          placeholder="Capture a thought…"
          aria-label="Add to intake"
          className="min-w-0 flex-1 rounded-sm border border-tile-edge bg-white/70 px-2 py-1.5 text-sm"
        />
        <button disabled={pending} className="keycap-dark px-3 py-1.5 font-label text-[11px] tracking-[0.14em] uppercase">
          {pending ? "…" : "Add"}
        </button>
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer font-type text-[11px] text-ink-muted">+ date / time (goes to GQueues)</summary>
        <div className="mt-1.5 flex flex-wrap gap-2">
          <input type="date" name="date" aria-label="Date" className="rounded-sm border border-tile-edge bg-white/70 px-2 py-1" />
          <input type="time" name="time" aria-label="Time (optional)" className="rounded-sm border border-tile-edge bg-white/70 px-2 py-1" />
          <select name="list" aria-label="GQueues list" defaultValue="per" className="rounded-sm border border-tile-edge bg-white/70 px-2 py-1">
            {lists.map((l) => (
              <option key={l.key} value={l.key}>
                {l.label}
              </option>
            ))}
          </select>
        </div>
        <p className="mt-1 font-type text-[10px] text-ink-muted">No date: goes to the Keep intake. Date without a time: all-day task.</p>
      </details>
      {state && <p className={`font-type text-[11px] ${state.ok ? "text-ink-muted" : "text-stamp"}`}>{state.message}</p>}
    </form>
  );
}
