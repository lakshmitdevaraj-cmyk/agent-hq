import { KIND_CLASS, KIND_LABEL, type ButtonKind } from "@/lib/buttonKinds";

/** One line that says what the button colours mean. */
export default function KindLegend({ className = "" }: { className?: string }) {
  return (
    <p className={`flex flex-wrap items-center gap-2 text-label text-muted ${className}`}>
      <span>Button colours:</span>
      {(Object.keys(KIND_CLASS) as ButtonKind[]).map((k) => (
        <span key={k} className={`rounded-md border px-1.5 py-0.5 ${KIND_CLASS[k]}`}>{KIND_LABEL[k]}</span>
      ))}
      <span className="rounded-md border border-red-500/60 bg-red-500/15 px-1.5 py-0.5 text-red-300">Delete</span>
    </p>
  );
}
