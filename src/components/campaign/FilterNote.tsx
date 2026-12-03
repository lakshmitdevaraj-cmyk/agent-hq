import { Button } from "@/components/ui";

/** "Showing N of M" while a search or filter is on, and an empty-result line with a Clear button when nothing matches. */
export default function FilterNote({ shown, total, active, noun, onClear }: { shown: number; total: number; active: boolean; noun: string; onClear: () => void }) {
  if (!active) return null;
  if (shown === 0) {
    return (
      <div className="mt-2 flex flex-wrap items-center gap-3 text-sm text-muted" role="status">
        <span>No {noun} match.</span>
        <Button variant="secondary" className="!h-8 !px-3" onClick={onClear}>Clear</Button>
      </div>
    );
  }
  return (
    <div className="mt-2 flex flex-wrap items-center gap-3 text-label text-muted" role="status">
      <span>Showing {shown} of {total}</span>
      <button type="button" onClick={onClear} className="text-primary hover:underline">Clear</button>
    </div>
  );
}
