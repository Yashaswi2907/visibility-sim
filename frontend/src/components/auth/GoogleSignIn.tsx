import { useEffect, useRef, useState } from "react";
import { api } from "../../services/api";

/* Minimal typing for Google Identity Services (https://developers.google.com/identity/gsi/web). */
interface GsiCredentialResponse { credential: string }
interface GsiApi {
  initialize(cfg: { client_id: string; callback: (r: GsiCredentialResponse) => void; ux_mode?: "popup"; auto_select?: boolean;
    cancel_on_tap_outside?: boolean; context?: "signin" | "signup" | "use"; itp_support?: boolean }): void;
  renderButton(el: HTMLElement, opts: { type?: "standard"; theme?: "outline" | "filled_blue" | "filled_black"; size?: "large";
    text?: "continue_with" | "signin_with"; shape?: "rectangular" | "pill"; logo_alignment?: "left"; width?: number; locale?: string }): void;
  disableAutoSelect(): void;
}
type GsiWindow = { google?: { accounts?: { id?: GsiApi } } };
const gsiOf = (): GsiApi | undefined => (window as unknown as GsiWindow).google?.accounts?.id;

const GSI_SRC = "https://accounts.google.com/gsi/client";
let gsiPromise: Promise<GsiApi> | null = null;
function loadGsi(): Promise<GsiApi> {
  const ready = gsiOf();
  if (ready) return Promise.resolve(ready);
  gsiPromise ??= new Promise<GsiApi>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = GSI_SRC; s.async = true; s.defer = true;
    s.onload = () => { const g = gsiOf(); if (g) resolve(g); else reject(new Error("gsi")); };
    s.onerror = () => { gsiPromise = null; reject(new Error("gsi")); };
    document.head.appendChild(s);
  });
  return gsiPromise;
}

let clientIdPromise: Promise<string | null> | null = null;
/** VITE_GOOGLE_CLIENT_ID wins; otherwise the backend's public VISIM_GOOGLE_CLIENT_ID. */
export function googleClientId(): Promise<string | null> {
  const fromBuild = (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim();
  if (fromBuild) return Promise.resolve(fromBuild);
  clientIdPromise ??= api.authProviders().then((p) => (p.google.enabled ? p.google.client_id : null)).catch(() => { clientIdPromise = null; return null; });
  return clientIdPromise;
}

type State = "loading" | "ready" | "not_configured" | "unavailable";

/**
 * Google's official "Continue with Google" button, rendered by Google Identity Services.
 * The ID token it returns is handed to `onCredential`; the backend verifies it.
 */
export default function GoogleSignIn({ onCredential, theme = "outline", text = "continue_with", disabled }:
  { onCredential: (credential: string) => void; theme?: "outline" | "filled_black"; text?: "continue_with" | "signin_with"; disabled?: boolean }) {
  const el = useRef<HTMLDivElement>(null);
  const cb = useRef(onCredential);
  cb.current = onCredential;
  const [state, setState] = useState<State>("loading");

  useEffect(() => {
    let alive = true;
    (async () => {
      const cid = await googleClientId();
      if (!alive) return;
      if (!cid) { setState("not_configured"); return; }
      try {
        const gsi = await loadGsi();
        if (!alive || !el.current) return;
        gsi.initialize({ client_id: cid, callback: (r) => cb.current(r.credential), ux_mode: "popup", auto_select: false,
          cancel_on_tap_outside: true, context: "signin", itp_support: true });
        const width = Math.min(400, Math.max(220, Math.round(el.current.getBoundingClientRect().width || 320)));
        gsi.renderButton(el.current, { type: "standard", theme, size: "large", text, shape: "rectangular", logo_alignment: "left", width });
        setState("ready");
      } catch {
        if (alive) setState("unavailable");
      }
    })();
    return () => { alive = false; };
  }, [theme, text]);

  return (
    <div data-testid="google-signin" aria-busy={state === "loading"}>
      <div ref={el} className={`min-h-[44px] ${state === "ready" ? "" : "hidden"} ${disabled ? "pointer-events-none opacity-50" : ""}`} />
      {state === "loading" && <div className="h-[44px] rounded-[8px] border border-current/15 animate-pulse" aria-label="Loading Google sign-in" />}
      {state === "not_configured" && (
        <p className="text-[13px] opacity-75 leading-snug">Google sign-in isn't set up on this server yet. An administrator can enable it with
          <code className="font-mono text-[12px] mx-1">VISIM_GOOGLE_CLIENT_ID</code>(see docs/authentication.md).</p>
      )}
      {state === "unavailable" && <p className="text-[13px] opacity-75" role="status">Google sign-in couldn't load. Check your connection or try again later.</p>}
    </div>
  );
}
