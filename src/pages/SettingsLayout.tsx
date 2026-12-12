import { NavLink, Outlet } from "react-router-dom";
import { SETTINGS_SECTIONS } from "@/lib/nav";
import { cn } from "@/lib/utils";

/** Settings (S8): a side menu, one section at a time. Narrow windows show the menu as a row above. */
export default function SettingsLayout() {
  return (
    <div className="flex flex-col gap-5 lg:flex-row lg:items-start">
      <nav aria-label="Settings sections" className="flex shrink-0 flex-wrap gap-1 lg:w-44 lg:flex-col">
        {SETTINGS_SECTIONS.map((s) => (
          <NavLink key={s.path} to={s.path ? `/settings/${s.path}` : "/settings"} end={!s.path} className={({ isActive }) => cn("nav-pill", isActive && "active")}>
            {s.label}
          </NavLink>
        ))}
      </nav>
      <div className="min-w-0 flex-1">
        <Outlet />
      </div>
    </div>
  );
}
