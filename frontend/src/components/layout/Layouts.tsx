import { motion } from "framer-motion";
import {
  Activity, Compass, Gauge, Globe2, Home, LogOut, MapPin, Menu, Navigation, Radar, ScrollText, Server, Settings2, ShieldCheck,
  SlidersHorizontal, User as UserIcon, Users, X,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link, NavLink, Navigate, Outlet, useLocation, useNavigate } from "react-router-dom";
import { toast, useAuth } from "../../store";
import type { Role } from "../../types/api";
import { Loading, ModeToggle } from "../common/ui";

export function Logo({ dark, admin }: { dark?: boolean; admin?: boolean }) {
  return (
    <Link to="/" className="flex items-center gap-2.5" aria-label="VisibilitySim home">
      <svg width="28" height="28" viewBox="0 0 32 32" aria-hidden>
        <rect width="32" height="32" rx="8" fill={dark ? "#f8fafd" : "#102747"} />
        <circle cx="16" cy="16" r="10.5" fill="none" stroke={dark ? "#a9c8e9" : "#397bc4"} strokeOpacity="0.55" strokeWidth="1.2" strokeDasharray="2 2.4" />
        <path d="M6 22 C 11 21, 12 11, 17 12 S 23 9, 26 8" stroke={admin ? "#a7b8e8" : dark ? "#397bc4" : "#bfddf7"} strokeWidth="2.6" fill="none" strokeLinecap="round" />
        <circle cx="26" cy="8" r="2.4" fill={dark ? "#102747" : "#f1d78e"} />
      </svg>
      <span className="font-display text-[17px] font-semibold tracking-tight">VisibilitySim</span>
    </Link>
  );
}

export function ModePill() {
  const mode = useAuth((s) => s.mode);
  if (!mode) return null;
  const aws = mode === "AWS";
  return (
    <span title={aws ? "Jobs run on AWS Lambda; data in DynamoDB and S3" : "Jobs run in a local worker; data in SQLite and local files"}
      className="text-[12px] font-semibold px-2.5 py-1 rounded-full border border-[#a9c8e9] bg-white/70 text-[#102747] flex items-center gap-1.5">
      <span className={`size-2 rounded-full ${aws ? "bg-[#397bc4]" : "bg-[#a7b8e8]"}`} />{aws ? "AWS mode" : "Local mode"}
    </span>
  );
}

/** Server-backed guard: the UI never decides permissions, it mirrors what /api/auth/me returns. */
export function RequireRole({ role, children }: { role: Role; children: ReactNode }) {
  const { user, checked, refresh } = useAuth();
  const loc = useLocation();
  useEffect(() => { if (!checked) refresh(); }, [checked, refresh]);
  if (!checked) return <div className="h-screen grid place-items-center"><Loading label="Checking session" /></div>;
  if (!user) return <Navigate to={role === "ADMIN" ? "/admin/login" : "/user/login"} replace state={{ from: loc.pathname }} />;
  if (user.role !== role) {
    return <Navigate to={user.role === "ADMIN" ? "/admin/dashboard" : "/user/dashboard"} replace state={{ denied: loc.pathname }} />;
  }
  return <>{children}</>;
}

function useLogout(target: string) {
  const logout = useAuth((s) => s.logout);
  const nav = useNavigate();
  return async () => {
    try { await logout(); toast.success("Signed out"); } catch { toast.error("Sign-out failed; session cleared locally"); }
    nav(target);
  };
}

const USER_NAV = [
  { to: "/user/dashboard", label: "Overview", short: "Overview", icon: Home },
  { to: "/user/route", label: "Find Safest Route", short: "Route", icon: Navigation },
  { to: "/user/journeys", label: "My Journeys", short: "Journeys", icon: Compass },
  { to: "/user/places", label: "Saved Places", short: "Places", icon: MapPin },
  { to: "/user/profile", label: "Profile", short: "Profile", icon: UserIcon },
];

export function UserLayout() {
  const user = useAuth((s) => s.user)!;
  const logout = useLogout("/user/login");
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => setOpen(false), [loc.pathname]);
  return (
    <div className="min-h-screen flex text-ink">
      {open && <div className="fixed inset-0 z-30 bg-[#102747]/30 lg:hidden" onClick={() => setOpen(false)} aria-hidden />}
      <aside className={`fixed lg:sticky top-0 z-40 h-screen w-64 shrink-0 frost border-y-0 border-l-0 flex flex-col transition-transform ${open ? "" : "-translate-x-full"} lg:translate-x-0`}>
        <div className="px-5 h-16 flex items-center justify-between"><Logo /><button className="lg:hidden" onClick={() => setOpen(false)} aria-label="Close menu"><X className="size-5" /></button></div>
        <nav className="flex-1 overflow-y-auto px-3 pt-2" aria-label="User portal">
          {USER_NAV.map(({ to, label, icon: Icon }) => (
            <NavLink key={to} to={to} className={({ isActive }) => `relative flex items-center gap-3 px-3 py-2.5 my-1 rounded-[10px] text-[15px] transition-colors ${isActive ? "text-[#102747] font-semibold" : "text-[#3e5373] hover:text-[#102747] hover:bg-white/70"}`}>
              {({ isActive }) => (<>
                {isActive && <motion.span layoutId="user-nav-active" className="absolute inset-0 rounded-[10px] bg-white shadow-[0_6px_18px_-12px_rgb(16_39_71/0.6)] border border-[#a9c8e9]" transition={{ type: "spring", stiffness: 500, damping: 38 }} />}
                {isActive && <motion.span layoutId="user-nav-bar" className="absolute left-0 top-2 bottom-2 w-[3px] rounded-full bg-[#397bc4]" />}
                <Icon className={`relative size-[18px] ${isActive ? "text-[#397bc4]" : ""}`} /><span className="relative">{label}</span>
              </>)}
            </NavLink>
          ))}
        </nav>
        <div className="p-4 border-t border-[#a9c8e9]/70 text-[13px]">
          <div className="truncate font-semibold">{user.name}</div>
          <div className="truncate text-[#4b5f7d]">{user.email}</div>
          <button onClick={logout} className="mt-3 flex items-center gap-2 text-[#2c64a3] hover:text-[#102747] font-medium"><LogOut className="size-4" />Sign out</button>
        </div>
      </aside>
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-14 flex items-center justify-between px-4 md:px-6 sticky top-0 z-20 frost border-x-0 border-t-0">
          <div className="flex items-center gap-3">
            <button className="lg:hidden" onClick={() => setOpen(true)} aria-label="Open menu"><Menu className="size-6" /></button>
            <span className="lg:hidden"><Logo /></span>
          </div>
          <ModePill />
        </header>
        <main className="flex-1 px-3 sm:px-4 md:px-6 py-6 pb-24 lg:pb-8"><Outlet /></main>
      </div>
      <nav aria-label="Quick navigation" className="lg:hidden fixed bottom-0 inset-x-0 z-30 frost border-x-0 border-b-0 grid grid-cols-5">
        {USER_NAV.map(({ to, short, icon: Icon }) => (
          <NavLink key={to} to={to} className={({ isActive }) => `flex flex-col items-center justify-center gap-0.5 h-16 text-[11px] font-medium ${isActive ? "text-[#397bc4]" : "text-[#3e5373]"}`}>
            <Icon className="size-5" />{short}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}

const ADMIN_NAV = [
  { to: "/admin/dashboard", label: "Overview", icon: Gauge },
  { to: "/admin/users", label: "Users", icon: Users },
  { to: "/admin/simulations", label: "Route & Simulation Activity", icon: Activity },
  { to: "/admin/data-sources", label: "Road & Weather Data", icon: Globe2 },
  { to: "/admin/risk", label: "Risk & Optimization", icon: Radar },
  { to: "/admin/model-settings", label: "Model Settings", icon: SlidersHorizontal },
  { to: "/admin/system", label: "AWS & System Health", icon: Server },
  { to: "/admin/audit", label: "Audit Logs", icon: ScrollText },
];
const ADMIN_EXTRA = [
  { to: "/admin/profile", label: "Admin Profile", icon: Settings2 },
];

export function AdminLayout() {
  const user = useAuth((s) => s.user)!;
  const logout = useLogout("/admin/login");
  const loc = useLocation();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [loc.pathname]);
  return (
    <div className="min-h-screen admin-light text-[#102747]">
      <header className="h-14 flex items-center justify-between px-4 sticky top-0 z-40 frost border-x-0 border-t-0">
        <div className="flex items-center gap-4">
          <button className="lg:hidden" onClick={() => setOpen(!open)} aria-label="Toggle menu"><Menu className="size-5" /></button>
          <Logo />
          <span className="hidden md:flex items-center gap-1.5 text-[13px] font-semibold text-[#2c64a3]"><ShieldCheck className="size-4" />Operations console</span>
        </div>
        <div className="flex items-center gap-4 text-[13px]">
          <ModePill />
          <ModeToggle />
          <span className="hidden sm:inline text-[#3e5373]">{user.email}</span>
          <button onClick={logout} className="flex items-center gap-1.5 text-[#2c64a3] hover:text-[#102747] font-medium"><LogOut className="size-4" />Sign out</button>
        </div>
      </header>
      <div className="flex">
        <nav aria-label="Admin panel" className={`fixed lg:sticky top-14 z-30 h-[calc(100vh-3.5rem)] w-64 shrink-0 frost border-y-0 border-l-0 py-3 px-2 overflow-y-auto transition-transform ${open ? "" : "-translate-x-full"} lg:translate-x-0`}>
          {ADMIN_NAV.map(({ to, label, icon: Icon }) => (
            <NavLink key={to} to={to} className={({ isActive }) => `relative flex items-center gap-3 px-3 py-2.5 my-0.5 rounded-[10px] text-[14px] ${isActive ? "text-[#102747] font-semibold" : "text-[#3e5373] hover:text-[#102747] hover:bg-white/70"}`}>
              {({ isActive }) => (<>
                {isActive && <motion.span layoutId="admin-nav-active" className="absolute inset-0 rounded-[10px] bg-white border border-[#a9c8e9] shadow-[0_6px_18px_-12px_rgb(16_39_71/0.6)]" transition={{ type: "spring", stiffness: 500, damping: 38 }} />}
                {isActive && <motion.span layoutId="admin-nav-bar" className="absolute left-0 top-2 bottom-2 w-[3px] rounded-full bg-[#397bc4]" />}
                <Icon className={`relative size-4 shrink-0 ${isActive ? "text-[#397bc4]" : ""}`} /><span className="relative">{label}</span>
              </>)}
            </NavLink>
          ))}
          <div className="mt-3 pt-3 border-t border-[#a9c8e9]/70">
            {ADMIN_EXTRA.map(({ to, label, icon: Icon }) => (
              <NavLink key={to} to={to} className={({ isActive }) => `flex items-center gap-3 px-3 py-2 rounded-[10px] text-[13.5px] ${isActive ? "bg-white text-[#102747] font-semibold" : "text-[#4b5f7d] hover:text-[#102747]"}`}>
                <Icon className="size-4 shrink-0" />{label}
              </NavLink>
            ))}
          </div>
        </nav>
        <main className="flex-1 min-w-0 px-5 md:px-8 py-6 topo min-h-[calc(100vh-3.5rem)]"><Outlet /></main>
      </div>
    </div>
  );
}
