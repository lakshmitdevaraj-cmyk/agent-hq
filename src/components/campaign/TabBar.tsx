import type { KeyboardEvent } from "react";

export type TabDef<Id extends string> = { id: Id; label: string; count?: number | null };

/** A row of tabs (role="tablist"). The chosen one has aria-selected; the arrow keys move between them. */
export default function TabBar<Id extends string>({ tabs, value, onChange, label = "Campaign sections" }: { tabs: TabDef<Id>[]; value: Id; onChange: (id: Id) => void; label?: string }) {
  const onKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const next = tabs[(i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
    onChange(next.id);
    requestAnimationFrame(() => document.getElementById(`campaign-tab-${next.id}`)?.focus());
  };
  return (
    <div role="tablist" aria-label={label} className="mb-4 flex max-w-full gap-1 overflow-x-auto border-b border-line">
      {tabs.map((t, i) => {
        const on = t.id === value;
        return (
          <button
            key={t.id}
            id={`campaign-tab-${t.id}`}
            role="tab"
            type="button"
            aria-selected={on}
            aria-controls={`campaign-panel-${t.id}`}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(t.id)}
            onKeyDown={(e) => onKey(e, i)}
            className={`-mb-px whitespace-nowrap border-b-2 px-4 py-2.5 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 ${on ? "border-primary text-fg" : "border-transparent text-muted hover:text-fg"}`}
          >
            {t.label}
            {t.count !== null && t.count !== undefined && <span className="ml-1.5 text-label font-normal text-muted">{t.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
