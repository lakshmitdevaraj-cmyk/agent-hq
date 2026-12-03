import { useState } from "react";
import { call } from "@/lib/api";
import { usePolling } from "@/lib/usePolling";
import type { MenuCounts } from "@/lib/today";

/**
 * The numbers beside the menu items (follow-ups due, replies waiting, approvals waiting). One cheap, read-only call
 * (outreach.menu.counts: three counts, no writes), refreshed every 2 minutes while the tab is visible. It does not use
 * followups.list, which works out and rewrites every follow-up row.
 */
export function useMenuCounts(): MenuCounts | null {
  const [c, setC] = useState<MenuCounts | null>(null);
  usePolling(async () => { try { setC(await call<MenuCounts>("outreach.menu.counts")); } catch { /* the badges simply stay as they were */ } }, 120000, []);
  return c;
}
