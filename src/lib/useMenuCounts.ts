import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { call } from "@/lib/api";
import { useLive } from "@/lib/useLive";
import type { MenuCounts } from "@/lib/today";

/**
 * The numbers beside the menu items (follow-ups due, replies waiting, approvals waiting). One cheap, read-only call
 * (outreach.menu.counts: three counts, no writes). No timer: it loads once, and looks again only when the tab is shown again
 * or she moves to another page, and only if the change number moved. It does not use followups.list, which works out and
 * rewrites every follow-up row.
 */
export function useMenuCounts(): MenuCounts | null {
  const { data, check } = useLive<MenuCounts>("menu", () => call<MenuCounts>("outreach.menu.counts"));
  const { pathname } = useLocation();
  useEffect(() => { void check(); }, [pathname, check]);
  return data ?? null;
}
