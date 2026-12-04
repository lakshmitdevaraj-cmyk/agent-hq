import type { ReactNode } from "react";

export function Section({ title, children, note }: { title: string; children: ReactNode; note?: ReactNode }) {
  return (
    <section className="glass flex min-w-0 flex-col gap-3 p-5">
      <h2 className="text-[18px] font-semibold text-fg">{title}</h2>
      {children}
      {note && <p className="text-label text-muted">{note}</p>}
    </section>
  );
}

export function Tile({ label, value, small, tone, muted }: { label: string; value: ReactNode; small?: ReactNode; tone?: "warn"; muted?: boolean }) {
  return (
    <div className="glass min-w-0 p-4">
      <div className="text-sm text-fg2">{label}</div>
      <div className={`mt-1 font-bold leading-tight ${muted ? "text-[20px] text-muted" : tone === "warn" ? "text-[32px] text-amber" : "text-[32px] text-fg"}`}>{value}</div>
      {small && <div className="mt-1 text-label text-muted">{small}</div>}
    </div>
  );
}

/** A horizontal bar: width is the share of the biggest row (0..100). */
export function Bar({ percent, tone = "primary" }: { percent: number; tone?: "primary" | "ok" | "warn" | "bad" }) {
  const bg = { primary: "bg-primary", ok: "bg-green", warn: "bg-amber", bad: "bg-red" }[tone];
  return (
    <div className="h-2 w-full min-w-[80px] rounded-full bg-inset" aria-hidden="true">
      <div className={`h-2 rounded-full ${bg}`} style={{ width: `${Math.max(0, Math.min(100, percent))}%` }} />
    </div>
  );
}
