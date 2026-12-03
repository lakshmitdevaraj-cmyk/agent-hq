import { NavLink } from "react-router-dom";
import {
  BarChart3,
  CalendarClock,
  Contact,
  Inbox as InboxIcon,
  Send,
  Settings as SettingsIcon,
  Sun,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import ThemeSwitch from "./ThemeSwitch";
import { useMenuCounts } from "@/lib/useMenuCounts";
import { badgeFor } from "@/lib/today";
import { MENU } from "@/lib/nav";

const ICONS: Record<(typeof MENU)[number]["to"], LucideIcon> = {
  "/": Sun,
  "/outreach": Send,
  "/prospects": Contact,
  "/followups": CalendarClock,
  "/inbox": InboxIcon,
  "/analytics": BarChart3,
  "/settings": SettingsIcon,
};

export default function Sidebar() {
  const counts = useMenuCounts();
  return (
    <aside className="sticky top-0 flex h-screen w-[200px] shrink-0 flex-col gap-1 overflow-y-auto border-r border-line bg-card px-3 py-5 lg:w-[232px]">
      <div className="flex items-center gap-2.5 px-2 pb-5">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-primary/40 bg-primary/15 font-bold text-primary">A</div>
        <div className="text-xl font-bold">Alcance</div>
      </div>
      <nav aria-label="Main" className="flex flex-col gap-1">
        {MENU.map(({ to, label }) => {
          const Icon = ICONS[to];
          return (
            <NavLink key={to} to={to} end={to === "/"} className={({ isActive }) => cn("nav-pill", isActive && "active")}>
              <Icon size={18} strokeWidth={2} aria-hidden />
              <span>{label}</span>
              {badgeFor(to, counts) !== null && <span className="ml-auto rounded-full bg-primary/15 px-2 text-label font-semibold text-primary" aria-label={`${badgeFor(to, counts)} waiting`}>{badgeFor(to, counts)}</span>}
            </NavLink>
          );
        })}
      </nav>
      <div className="mt-auto px-1 pt-4">
        <p className="mb-1.5 text-label font-medium text-fg2">Theme</p>
        <ThemeSwitch />
      </div>
    </aside>
  );
}
