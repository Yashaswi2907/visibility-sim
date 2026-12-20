import { Eye, EyeOff, Link2, ShieldCheck } from "lucide-react";
import { useState, type FormEvent, type InputHTMLAttributes } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import GoogleSignIn from "../../components/auth/GoogleSignIn";
import { Button, ErrorBox, Field, Input } from "../../components/common/ui";
import { Logo } from "../../components/layout/Layouts";
import { api, ApiError, setCsrf } from "../../services/api";
import { toast, useAuth } from "../../store";
import type { User } from "../../types/api";

type Portal = "user" | "admin";

function useAfterLogin() {
  const setUser = useAuth((s) => s.setUser);
  const refresh = useAuth((s) => s.refresh);
  const nav = useNavigate();
  return async (redirect: string, user: User, csrf?: string) => {
    if (csrf) setCsrf(csrf);
    setUser(user);
    await refresh(); // picks up mode + CSRF token from the server
    nav(redirect, { replace: true });
  };
}

/** Password field with a show/hide toggle. */
export function PasswordInput(props: InputHTMLAttributes<HTMLInputElement>) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <Input {...props} type={show ? "text" : "password"} className={`pr-11 ${props.className ?? ""}`} />
      <button type="button" onClick={() => setShow(!show)} aria-label={show ? "Hide password" : "Show password"} aria-pressed={show}
        className="absolute right-1 top-1/2 -translate-y-1/2 size-9 grid place-items-center rounded-[6px] opacity-60 hover:opacity-100">
        {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </button>
    </div>
  );
}

function Divider({ dark }: { dark?: boolean }) {
  return (
    <div className={`flex items-center gap-3 my-5 text-[13px] ${dark ? "text-ivory/55" : "text-[#4b5f7d]"}`} aria-hidden>
      <span className="h-px flex-1 bg-current opacity-30" />or<span className="h-px flex-1 bg-current opacity-30" />
    </div>
  );
}

interface LinkRequest { link_token: string; email: string; message: string }
function linkRequestFrom(e: unknown): LinkRequest | null {
  if (!(e instanceof ApiError) || e.status !== 409) return null;
  const m = (e.details as { error?: { message?: unknown } } | undefined)?.error?.message;
  return m && typeof m === "object" && (m as { code?: string }).code === "link_required" ? (m as LinkRequest) : null;
}

/** Google button + the one-time "confirm your password to connect Google" step. */
function GoogleArea({ portal, dark, onDone }: { portal: Portal; dark?: boolean; onDone: (r: { user: User; redirect: string; csrf_token: string }) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [link, setLink] = useState<LinkRequest | null>(null);
  const [pw, setPw] = useState("");
  const onCredential = async (credential: string) => {
    setBusy(true); setErr(null);
    try {
      await onDone(await api.googleLogin({ credential, portal }));
    } catch (e) {
      const lr = linkRequestFrom(e);
      if (lr) setLink(lr); else setErr(e);
    } finally { setBusy(false); }
  };
  const confirmLink = async (e: FormEvent) => {
    e.preventDefault();
    if (!link) return;
    setBusy(true); setErr(null);
    try { await onDone(await api.googleLink({ link_token: link.link_token, password: pw })); }
    catch (e2) { setErr(e2); } finally { setBusy(false); }
  };
  if (link) {
    return (
      <form onSubmit={confirmLink} className={`rounded-[10px] p-4 space-y-3 ${dark ? "bg-white/5 border border-ivory/15" : "bg-[#edf6fa] border border-[#a9c8e9]"}`}>
        <div className="flex gap-2 items-start"><Link2 className="size-4 mt-0.5 shrink-0" />
          <p className="text-sm">An account for <strong>{link.email}</strong> already exists. Enter its password once to connect your Google account.
            Your role, trips and saved results stay as they are.</p></div>
        <Field label="Current password"><PasswordInput autoComplete="current-password" required value={pw} onChange={(e) => setPw(e.target.value)} autoFocus /></Field>
        {err !== null && <ErrorBox error={err} />}
        <div className="flex gap-2">
          <Button type="submit" busy={busy} variant={dark ? "admin" : "primary"} disabled={!pw}>Connect and sign in</Button>
          <Button type="button" variant="ghost" onClick={() => { setLink(null); setPw(""); setErr(null); }}>Cancel</Button>
        </div>
      </form>
    );
  }
  return (
    <div className="space-y-3">
      <GoogleSignIn onCredential={(c) => void onCredential(c)} theme={dark ? "filled_black" : "outline"} disabled={busy} />
      {busy && <p className="text-[13px] opacity-75" role="status">Verifying your Google account…</p>}
      {err !== null && <ErrorBox error={err} />}
    </div>
  );
}

/** Product illustration: two real-looking route alternatives across contour lines, one crossing a fog band. */
function RouteIllustration() {
  return (
    <svg viewBox="0 0 420 300" className="w-full max-w-[460px]" role="img" aria-label="Illustration: two route alternatives, one passing through a fog band">
      <defs>
        <linearGradient id="fogband" x1="0" x2="1"><stop offset="0" stopColor="#dcebf7" stopOpacity="0" /><stop offset=".5" stopColor="#dcebf7" stopOpacity=".55" /><stop offset="1" stopColor="#dcebf7" stopOpacity="0" /></linearGradient>
      </defs>
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <path key={i} d={`M-10 ${70 + i * 38} C 90 ${40 + i * 40}, 170 ${110 + i * 30}, 260 ${70 + i * 36} S 400 ${60 + i * 42}, 440 ${80 + i * 34}`}
          fill="none" stroke="#bfddf7" strokeOpacity={0.13 + i * 0.02} strokeWidth="1" />
      ))}
      <rect x="150" y="120" width="140" height="150" fill="url(#fogband)" transform="rotate(-18 220 195)" />
      <path d="M60 250 C 110 220, 120 170, 170 160 S 250 175, 280 120 S 340 60, 360 50" fill="none" stroke="#7f9cc4" strokeWidth="5" strokeLinecap="round" strokeDasharray="1 0" />
      <path d="M60 250 C 90 200, 70 130, 130 100 S 250 80, 290 70 S 340 55, 360 50" fill="none" stroke="#ffffff" strokeWidth="9" strokeLinecap="round" />
      <path d="M60 250 C 90 200, 70 130, 130 100 S 250 80, 290 70 S 340 55, 360 50" fill="none" stroke="#397bc4" strokeWidth="5" strokeLinecap="round" />
      <circle cx="60" cy="250" r="11" fill="#102747" stroke="#ffffff" strokeWidth="3" /><text x="60" y="254.5" textAnchor="middle" fontSize="12" fontWeight="700" fill="#fff">A</text>
      <circle cx="360" cy="50" r="11" fill="#397bc4" stroke="#ffffff" strokeWidth="3" /><text x="360" y="54.5" textAnchor="middle" fontSize="12" fontWeight="700" fill="#fff">B</text>
      <g transform="translate(196 64)"><rect width="118" height="30" rx="6" fill="#ffffff" /><circle cx="14" cy="15" r="5" fill="#2fbf71" />
        <text x="26" y="19.5" fontSize="12" fontWeight="600" fill="#102747">Lower est. risk</text></g>
      <g transform="translate(206 198)"><rect width="112" height="30" rx="6" fill="#102747" stroke="#f07a2a" /><circle cx="14" cy="15" r="5" fill="#f07a2a" />
        <text x="26" y="19.5" fontSize="12" fontWeight="600" fill="#f8fafd">Fog · 120 m vis.</text></g>
    </svg>
  );
}

function UserShell({ children, title, intro }: { children: React.ReactNode; title: string; intro: string }) {
  return (
    <div className="min-h-screen grid lg:grid-cols-[1fr_minmax(420px,520px)] bg-winter">
      <aside className="hidden lg:flex flex-col justify-between bg-forest topo-dark text-ivory p-12 relative overflow-hidden">
        <Logo dark />
        <div className="space-y-8">
          <RouteIllustration />
          <div>
            <p className="font-display text-[44px] leading-[1.02] max-w-lg">Compare the routes before winter compares them for you.</p>
            <p className="text-ivory/70 mt-4 max-w-md leading-relaxed">VisibilitySim checks fog, visibility and road conditions along each available route
              for the time you'll actually be there.</p>
          </div>
        </div>
        <p className="text-[13px] text-ivory/50 max-w-md">Risk and visibility are modelled estimates from weather data, not roadside sensor readings.</p>
      </aside>
      <main className="flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-[400px] text-[#102747]">
          <div className="lg:hidden mb-8"><Logo /></div>
          <h1 className="font-display text-[34px] leading-tight">{title}</h1>
          <p className="text-[15px] text-[#3e5373] mt-1 mb-7">{intro}</p>
          {children}
        </div>
      </main>
    </div>
  );
}

/** Honest password reset: the server reports that email delivery is not configured. */
function ForgotPassword({ initialEmail }: { initialEmail: string }) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState(initialEmail);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<unknown>(null);
  if (!open) return <button type="button" onClick={() => { setOpen(true); setEmail(initialEmail); }} className="text-sm font-medium text-[#2c64a3] hover:underline">Forgot password?</button>;
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try { setMsg((await api.forgotPassword(email)).message); } catch (e2) { setErr(e2); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="rounded-[10px] bg-[#edf6fa] border border-[#a9c8e9] p-4 space-y-3 text-[#102747]" aria-label="Reset password">
      <p className="text-sm font-semibold">Reset your password</p>
      {msg ? <p className="text-sm" role="status">{msg}</p> : (<>
        <Field label="Email"><Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        {err !== null && <ErrorBox error={err} />}
        <div className="flex gap-2"><Button type="submit" busy={busy} size="sm">Continue</Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>Cancel</Button></div>
      </>)}
    </form>
  );
}

function fromState(state: unknown): string | null {
  const f = (state as { from?: string } | null)?.from;
  return f?.startsWith("/user/") ? f : null;
}

export function UserLogin() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const after = useAfterLogin();
  const loc = useLocation();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!email || !password) { setErr(new Error("Enter your email and password.")); return; }
    setBusy(true); setErr(null);
    try {
      const r = await api.userLogin({ email, password });
      toast.success(`Welcome back, ${r.user.name}`);
      await after(fromState(loc.state) ?? r.redirect, r.user);
    } catch (e2) { setErr(e2); } finally { setBusy(false); }
  };
  return (
    <UserShell title="Sign in" intro="Plan your next winter journey.">
      <GoogleArea portal="user" onDone={async (r) => { toast.success(`Welcome, ${r.user.name}`); await after(fromState(loc.state) ?? r.redirect, r.user, r.csrf_token); }} />
      <Divider />
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Email"><Input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="Password"><PasswordInput autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        {err !== null && <ErrorBox error={err} />}
        <Button type="submit" busy={busy} className="w-full h-11">Sign in with email</Button>
      </form>
      <div className="mt-3"><ForgotPassword initialEmail={email} /></div>
      <div className="mt-7 text-sm flex flex-wrap gap-x-6 gap-y-2 justify-between">
        <span>New here? <Link className="font-semibold text-[#2c64a3] underline underline-offset-4" to="/user/register">Create an account</Link></span>
        <Link className="text-[#3e5373] hover:text-[#102747]" to="/admin/login">Administrator login</Link>
      </div>
    </UserShell>
  );
}

export function UserRegister() {
  const [form, setForm] = useState({ name: "", email: "", password: "", confirm: "" });
  const [terms, setTerms] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const after = useAfterLogin();
  const pwIssue = form.password && (form.password.length < 10 || form.password === form.password.toLowerCase() || form.password === form.password.toUpperCase() || !/\d/.test(form.password))
    ? "At least 10 characters with upper- and lower-case letters and a digit." : undefined;
  const mismatch = form.confirm && form.confirm !== form.password ? "Passwords do not match." : undefined;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (pwIssue || mismatch || !terms) return;
    setBusy(true); setErr(null);
    try {
      const r = await api.register({ name: form.name, email: form.email, password: form.password, accepted_terms: true });
      setCsrf(r.csrf_token);
      toast.success("Account created");
      await after("/user/dashboard", r.user);
    } catch (e2) { setErr(e2); } finally { setBusy(false); }
  };
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });
  return (
    <UserShell title="Create your account" intro="Save journeys and re-check them before you leave.">
      <GoogleArea portal="user" onDone={async (r) => { toast.success(`Welcome, ${r.user.name}`); await after(r.redirect, r.user, r.csrf_token); }} />
      <Divider />
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Name"><Input required value={form.name} onChange={set("name")} autoComplete="name" /></Field>
        <Field label="Email"><Input type="email" required value={form.email} onChange={set("email")} autoComplete="email" /></Field>
        <Field label="Password" error={pwIssue}><PasswordInput required value={form.password} onChange={set("password")} autoComplete="new-password" aria-invalid={!!pwIssue} /></Field>
        <Field label="Confirm password" error={mismatch}><PasswordInput required value={form.confirm} onChange={set("confirm")} autoComplete="new-password" aria-invalid={!!mismatch} /></Field>
        <label className="flex items-start gap-2.5 text-sm text-[#34496a]">
          <input type="checkbox" checked={terms} onChange={(e) => setTerms(e.target.checked)} className="mt-0.5 size-4" required />
          <span>I accept the <Link to="/terms" className="underline underline-offset-2 text-[#2c64a3]">terms of use</Link> and understand that VisibilitySim gives model estimates, not guarantees of safe travel.</span>
        </label>
        {err !== null && <ErrorBox error={err} />}
        <Button type="submit" busy={busy} className="w-full h-11" disabled={!form.name || !form.email || !!pwIssue || !!mismatch || !form.confirm || !terms}>Create account</Button>
        <p className="text-xs text-[#4b5f7d]">New accounts always have the standard user role.</p>
      </form>
      <div className="mt-6 text-sm">Already registered? <Link className="font-semibold text-[#2c64a3] underline underline-offset-4" to="/user/login">Sign in</Link></div>
    </UserShell>
  );
}

export function AdminLogin() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const after = useAfterLogin();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!email || !password) { setErr(new Error("Enter your administrator email and password.")); return; }
    setBusy(true); setErr(null);
    try {
      const r = await api.adminLogin({ email, password });
      toast.success("Administrator session started");
      await after(r.redirect, r.user);
    } catch (e2) { setErr(e2); } finally { setBusy(false); }
  };
  return (
    <div className="min-h-screen bg-winter topo admin-light text-[#102747] flex items-center justify-center p-6">
      <div className="w-full max-w-md">
        <div className="flex items-center justify-between mb-8"><Logo /><span className="text-[13px] text-[#2c64a3] font-semibold flex items-center gap-1.5"><ShieldCheck className="size-4" />Restricted area</span></div>
        <div className="frost rounded-[16px] p-7 shadow-[0_30px_80px_-40px_rgb(16_39_71/0.6)]">
          <h1 className="font-display text-[30px]">Administrator sign-in</h1>
          <p className="text-sm text-[#3e5373] mt-1 mb-6">Only existing administrator accounts can enter. Google sign-in never grants administrator access by itself.</p>
          <GoogleArea portal="admin" onDone={async (r) => { toast.success("Administrator session started"); await after(r.redirect, r.user, r.csrf_token); }} />
          <Divider />
          <form onSubmit={submit} className="space-y-4" noValidate>
            <Field label="Admin email"><Input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
            <Field label="Password"><PasswordInput autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
            {err !== null && <ErrorBox error={err} />}
            <Button type="submit" variant="admin" busy={busy} className="w-full h-11">Enter console</Button>
          </form>
        </div>
        <p className="text-[13px] text-[#3e5373] mt-5 flex justify-between">Every sign-in attempt is audited.<Link to="/user/login" className="underline underline-offset-4 hover:text-[#102747]">User login</Link></p>
      </div>
    </div>
  );
}
