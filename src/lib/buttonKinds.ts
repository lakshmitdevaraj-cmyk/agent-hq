// A button's colour says what pressing it costs or does (batch 13 Dec, item 24). Delete stays red. Pure.
export type ButtonKind = "free" | "paid" | "ai" | "send";

export const KIND_CLASS: Record<ButtonKind, string> = {
  free: "border-line bg-inset text-fg hover:bg-fg/10",
  paid: "border-amber-500/60 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25",
  ai: "border-violet-500/60 bg-violet-500/15 text-violet-300 hover:bg-violet-500/25",
  send: "border-primary/60 bg-primary/15 text-primary hover:bg-primary/25",
};

export const KIND_LABEL: Record<ButtonKind, string> = { free: "Free check", paid: "Costs money (Apify)", ai: "AI writing", send: "Sends" };
