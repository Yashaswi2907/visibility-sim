import {
  Cloudy, FileDown, Gauge, Globe2, Home, LogOut, Menu, Navigation, Route, Server, Settings2, ShieldCheck, SlidersHorizontal,
  User as UserIcon, Users, X,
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
        <rect width="32" height="32" rx="5" fill={dark ? "#eef7fb" : "#0b1b2e"} />
        <path d="M5 22 L13 10 L19 18 L27 8" stroke={admin ? "#39d0c4" : dark ? "#0b1b2e" : "#7fe3f0"} strokeWidth="2.4" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M4 25h24" stroke="#c56d43" strokeWidth="2" strokeDasharray="3 3" />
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
      className={`font-mono text-[10.5px] tracking-[0.14em] px-2 py-0.5 rounded-[2px] border ${aws ? "border-burnt text-burnt" : "border-sage text-sage"}`}>
      {aws ? "AWS MODE" : "LOCAL MODE"}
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
  { to: "/user/dashboard", label: "Home", icon: Home },
  { to: "/user/route", label: "Find Safest Route", icon: Navigation },
  { to: "/user/trips", label: "My Trips", icon: Route },
  { to: "/user/results", label: "Saved Results", icon: FileDown },
  { to: "/user/profile", label: "My Account", icon: UserIcon },
];

export function UserLayout() {
  const user = useAuth((s) => s.user)!;
  const logout = useLogout("/user/login");
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => setOpen(false), [loc.pathname]);
  return (
    <div className="min-h-screen flex bg-paper text-ink">
      {open && <div className="fixed inset-0 z-30 bg-black/40 lg:hidden" onClick={() => setOpen(false)} aria-hidden />}
      <aside className={`fixed lg:sticky top-0 z-40 h-screen w-60 shrink-0 bg-forest text-ivory flex flex-col transition-transform ${open ? "" : "-translate-x-full"} lg:translate-x-0`}>
        <div className="px-5 h-16 flex items-center justify-between border-b border-ivory/10"><Logo dark /><button className="lg:hidden" onClick={() => setOpen(false)} aria-label="Close menu"><X className="size-5" /></button></div>
        <nav className="flex-1 overflow-y-auto px-3 pt-4" aria-label="User portal">
          {USER_NAV.map(({ to, label, icon: Icon }) => (
            <NavLink key={to} to={to} className={({ isActive }) => `flex items-center gap-3 px-3 py-2.5 my-1 rounded-[12px] text-[14.5px] transition-colors ${isActive ? "bg-gradient-to-r from-turquoise/30 to-transparent text-white shadow-[inset_3px_0_0_#12c8b8]" : "text-ivory/70 hover:text-white hover:bg-white/5"}`}>
              <Icon className="size-[18px]" />{label}
            </NavLink>
          ))}
        </nav>
        <div className="p-4 border-t border-ivory/10 text-xs">
          <div className="truncate font-medium">{user.name}</div>
          <div className="truncate opacity-60">{user.email}</div>
          <button onClick={logout} className="mt-3 flex items-center gap-2 text-ivory/80 hover:text-white"><LogOut className="size-4" />Logout</button>
        </div>
      </aside>
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-14 flex items-center justify-between px-4 md:px-6 border-b border-ink/10 bg-paper/90 sticky top-0 z-20 backdrop-blur">
          <div className="flex items-center gap-3">
            <button className="lg:hidden" onClick={() => setOpen(true)} aria-label="Open menu"><Menu className="size-6" /></button>
            <span className="lg:hidden"><Logo /></span>
          </div>
          <ModePill />
        </header>
        <main className="flex-1 px-3 sm:px-4 md:px-6 py-5 pb-24 lg:pb-6"><Outlet /></main>
      </div>
      <nav aria-label="Quick navigation" className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-forest text-ivory grid grid-cols-5 border-t border-ivory/10">
        {USER_NAV.map(({ to, label, icon: Icon }) => (
          <NavLink key={to} to={to} className={({ isActive }) => `flex flex-col items-center justify-center gap-0.5 h-16 text-[10.5px] ${isActive ? "text-mint" : "text-ivory/70"}`}>
            <Icon className="size-5" />{label.replace("Find Safest Route", "Route").replace("Saved Results", "Saved").replace("My Account", "Account")}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}

const ADMIN_NAV = [
  { to: "/admin/dashboard", label: "Overview", icon: Gauge },
  { to: "/admin/simulations", label: "Route & Simulation Management", icon: Cloudy },
  { to: "/admin/data-sources", label: "Data Sources", icon: Globe2 },
  { to: "/admin/model-settings", label: "Model Settings", icon: SlidersHorizontal },
  { to: "/admin/system", label: "AWS & System Status", icon: Server },
  { to: "/admin/users", label: "User Management", icon: Users },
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
    <div className="min-h-screen bg-[#0e2034] text-ivory" data-theme="dark">
      <header className="h-12 flex items-center justify-between px-4 border-b border-brass/25 bg-forest sticky top-0 z-40">
        <div className="flex items-center gap-4">
          <button className="lg:hidden" onClick={() => setOpen(!open)} aria-label="Toggle menu"><Menu className="size-5" /></button>
          <Logo dark admin />
          <span className="hidden md:flex items-center gap-1.5 label-caps text-brass"><ShieldCheck className="size-3.5" />Operations console · administrator</span>
        </div>
        <div className="flex items-center gap-4 text-xs">
          <ModePill />
          <ModeToggle />
          <span className="hidden sm:inline font-mono opacity-70">{user.email}</span>
          <button onClick={logout} className="flex items-center gap-1.5 text-brass hover:text-ivory"><LogOut className="size-4" />Logout</button>
        </div>
      </header>
      <div className="flex">
        <nav aria-label="Admin panel" className={`fixed lg:sticky top-12 z-30 h-[calc(100vh-3rem)] w-64 shrink-0 bg-[#0a1828] border-r border-ivory/10 py-3 overflow-y-auto transition-transform ${open ? "" : "-translate-x-full"} lg:translate-x-0`}>
          {ADMIN_NAV.map(({ to, label, icon: Icon }, i) => (
            <NavLink key={to} to={to} className={({ isActive }) => `flex items-center gap-3 px-4 py-2 text-[12.5px] font-mono ${isActive ? "text-brass bg-brass/10" : "text-ivory/65 hover:text-ivory"}`}>
              <span className="opacity-40 w-5 text-[10px]">{String(i + 1).padStart(2, "0")}</span><Icon className="size-4 shrink-0" />{label}
            </NavLink>
          ))}
          <div className="mt-3 pt-3 border-t border-ivory/10">
            {ADMIN_EXTRA.map(({ to, label, icon: Icon }) => (
              <NavLink key={to} to={to} className={({ isActive }) => `flex items-center gap-3 px-4 py-1.5 text-[12px] font-mono ${isActive ? "text-brass bg-brass/10" : "text-ivory/50 hover:text-ivory"}`}>
                <span className="w-5" /><Icon className="size-4 shrink-0" />{label}
              </NavLink>
            ))}
          </div>
        </nav>
        <main className="flex-1 min-w-0 px-5 md:px-8 py-6 carto-grid-dark min-h-[calc(100vh-3rem)]"><Outlet /></main>
      </div>
    </div>
  );
}
