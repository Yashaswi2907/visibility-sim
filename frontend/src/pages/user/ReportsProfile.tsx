import { CheckCircle2, KeyRound, LogOut } from "lucide-react";
import GoogleSignIn from "../../components/auth/GoogleSignIn";
import { PasswordInput } from "../public/AuthPages";
import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { Button, ErrorBox, Field, Input, PageHeader, Readout } from "../../components/common/ui";
import { api } from "../../services/api";
import { toast, useAuth } from "../../store";
import type { User } from "../../types/api";
import { fmtDate } from "../../utils/risk";

export function PasswordForm() {
  const [cur, setCur] = useState("");
  const [nw, setNw] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try { await api.changePassword({ current_password: cur, new_password: nw }); setCur(""); setNw(""); toast.success("Password changed. Other sessions were signed out."); }
    catch (e2) { setErr(e2); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="space-y-3 max-w-sm">
      <Field label="Current password"><PasswordInput autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} /></Field>
      <Field label="New password" hint="At least 10 characters, with upper- and lower-case letters and a digit"><PasswordInput autoComplete="new-password" value={nw} onChange={(e) => setNw(e.target.value)} /></Field>
      {err !== null && <ErrorBox error={err} />}
      <Button type="submit" busy={busy} disabled={!cur || nw.length < 10}>Change password</Button>
    </form>
  );
}

const METHOD_LABEL = { password: "Email and password", google: "Google" } as const;

/** How this account signs in, and connecting / disconnecting Google. */
export function SignInMethods({ user, onChange }: { user: User; onChange: (u: User) => void }) {
  const methods = user.auth_methods ?? ["password"];
  const hasGoogle = methods.includes("google");
  const hasPassword = methods.includes("password");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const connect = async (credential: string) => {
    setBusy(true); setErr(null);
    try { const r = await api.googleConnect({ credential }); onChange(r.user); toast.success("Google account connected"); }
    catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const disconnect = async () => {
    setBusy(true); setErr(null);
    try { const r = await api.googleDisconnect(); onChange(r.user); toast.success("Google account disconnected"); }
    catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-4">
      <ul className="space-y-2">
        {(["password", "google"] as const).map((m) => (
          <li key={m} className="flex items-center gap-3 text-[15px]">
            {methods.includes(m) ? <CheckCircle2 className="size-5 text-[#397bc4]" /> : <span className="size-5 rounded-full border-2 border-current opacity-25" />}
            <span className={methods.includes(m) ? "" : "opacity-60"}>{METHOD_LABEL[m]}</span>
            {m === "google" && hasGoogle && user.google_email && <span className="text-[13px] opacity-65">{user.google_email}</span>}
          </li>
        ))}
      </ul>
      {!hasGoogle && (
        <div className="max-w-sm"><p className="text-sm opacity-75 mb-2">Connect Google to sign in with one click.</p>
          <GoogleSignIn onCredential={(c) => void connect(c)} text="continue_with" disabled={busy} /></div>
      )}
      {hasGoogle && (hasPassword
        ? <Button variant="secondary" size="sm" busy={busy} onClick={() => void disconnect()}>Disconnect Google</Button>
        : <p className="text-[13px] opacity-70 flex gap-1.5"><KeyRound className="size-4" />This account signs in with Google only, so Google can't be disconnected.</p>)}
      {err !== null && <ErrorBox error={err} />}
    </div>
  );
}

export function ProfileFacts({ user }: { user: User }) {
  return (
    <div className="grid sm:grid-cols-2 gap-6">
      <Readout label="Email" value={<span className="text-base font-medium">{user.email}</span>} />
      <Readout label="Role" value={user.role} />
      <Readout label="Account created" value={<span className="text-base">{fmtDate(user.created_at)}</span>} />
      <Readout label="Last sign-in" value={<span className="text-base">{fmtDate(user.last_login_at)}</span>} />
      <Readout label="Signs in with" value={<span className="text-base">{(user.auth_methods ?? ["password"]).map((m) => METHOD_LABEL[m]).join(" · ")}</span>} />
    </div>
  );
}

export function UserProfile() {
  const user = useAuth((s) => s.user)!;
  const setUser = useAuth((s) => s.setUser);
  const logout = useAuth((s) => s.logout);
  const nav = useNavigate();
  const [name, setName] = useState(user.name);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try { setUser(await api.updateProfile(name)); toast.success("Profile updated"); }
    catch (e) { toast.error((e as Error).message); } finally { setSaving(false); }
  };
  return (
    <div className="max-w-4xl">
      <PageHeader kicker="My account" title={user.name}>
        <Button variant="secondary" onClick={async () => { await logout(); nav("/user/login"); }}><LogOut className="size-4" />Logout</Button>
      </PageHeader>
      <div className="grid md:grid-cols-2 gap-12">
        <section className="space-y-6">
          <ProfileFacts user={user} />
          <div className="flex items-end gap-2 max-w-sm">
            <div className="flex-1"><Field label="Display name"><Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></Field></div>
            <Button busy={saving} disabled={!name.trim() || name === user.name} onClick={save}>Save</Button>
          </div>
          <p className="text-xs opacity-60">Roles can only be changed by an administrator.</p>
        </section>
        <section className="space-y-10">
          <div><h2 className="font-display text-xl mb-4">Sign-in methods</h2><SignInMethods user={user} onChange={setUser} /></div>
          {(user.auth_methods ?? ["password"]).includes("password") && <div><h2 className="font-display text-xl mb-4">Change password</h2><PasswordForm /></div>}
        </section>
      </div>
    </div>
  );
}
