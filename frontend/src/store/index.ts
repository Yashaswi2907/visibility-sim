import { create } from "zustand";
import { api, setCsrf } from "../services/api";
import type { User } from "../types/api";

// ---------------------------------------------------------------- auth
interface AuthState {
  user: User | null;
  mode: string | null;
  checked: boolean;
  refresh: () => Promise<User | null>;
  setUser: (u: User | null) => void;
  logout: () => Promise<void>;
}

export const useAuth = create<AuthState>((set) => ({
  user: null,
  mode: null,
  checked: false,
  refresh: async () => {
    try {
      const r = await api.me();
      setCsrf(r.csrf_token);
      set({ user: r.user, mode: r.mode, checked: true });
      return r.user;
    } catch {
      set({ user: null, checked: true });
      return null;
    }
  },
  setUser: (u) => set({ user: u, checked: true }),
  logout: async () => {
    try { await api.logout(); } finally { setCsrf(null); set({ user: null }); }
  },
}));

// ---------------------------------------------------------------- UI preferences
const prefersReduced = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
function stored<T>(k: string, d: T): T {
  try { const v = localStorage.getItem(k); return v === null ? d : (JSON.parse(v) as T); } catch { return d; }
}
function save(k: string, v: unknown) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } }

interface UiState {
  technical: boolean;
  lowQuality: boolean;
  reducedMotion: boolean;
  toggleTechnical: () => void;
  toggleQuality: () => void;
}
export const useUi = create<UiState>((set, get) => ({
  technical: stored("visim.technical", false),
  lowQuality: stored("visim.lowQuality", false),
  reducedMotion: !!prefersReduced,
  toggleTechnical: () => { const v = !get().technical; save("visim.technical", v); set({ technical: v }); },
  toggleQuality: () => { const v = !get().lowQuality; save("visim.lowQuality", v); set({ lowQuality: v }); },
}));

// ---------------------------------------------------------------- toasts
export interface Toast { id: number; kind: "success" | "error" | "info"; text: string }
interface ToastState { toasts: Toast[]; push: (kind: Toast["kind"], text: string) => void; dismiss: (id: number) => void }
let tid = 0;
export const useToasts = create<ToastState>((set) => ({
  toasts: [],
  push: (kind, text) => {
    const id = ++tid;
    set((s) => ({ toasts: [...s.toasts, { id, kind, text }] }));
    setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), kind === "error" ? 7000 : 4000);
  },
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));
export const toast = {
  success: (t: string) => useToasts.getState().push("success", t),
  error: (t: string) => useToasts.getState().push("error", t),
  info: (t: string) => useToasts.getState().push("info", t),
};

// ---------------------------------------------------------------- playback
export interface PlaybackState {
  frame: number;          // continuous time index (fractional between steps)
  steps: number;
  playing: boolean;
  speed: 1 | 2 | 4;
  selected: string | null;
  focusNonce: number;      // bump to ask the camera to refocus the selection
  setSteps: (n: number) => void;
  setFrame: (f: number) => void;
  play: () => void;
  pause: () => void;
  reset: () => void;
  step: (d: number) => void;
  setSpeed: (s: 1 | 2 | 4) => void;
  select: (id: string | null, focus?: boolean) => void;
  advance: (dtSeconds: number) => void;
}

/** One simulation step per second at 1x. */
export const usePlayback = create<PlaybackState>((set, get) => ({
  frame: 0,
  steps: 0,
  playing: false,
  speed: 1,
  selected: null,
  focusNonce: 0,
  setSteps: (n) => set({ steps: n, frame: 0, playing: false }),
  setFrame: (f) => set({ frame: Math.max(0, Math.min(get().steps - 1, f)) }),
  play: () => {
    const { frame, steps } = get();
    set({ playing: true, frame: frame >= steps - 1 ? 0 : frame });
  },
  pause: () => set({ playing: false }),
  reset: () => set({ playing: false, frame: 0 }),
  step: (d) => {
    const { frame, steps } = get();
    set({ playing: false, frame: Math.max(0, Math.min(steps - 1, Math.round(frame) + d)) });
  },
  setSpeed: (s) => set({ speed: s }),
  select: (id, focus = true) => set((s) => ({ selected: id, focusNonce: focus ? s.focusNonce + 1 : s.focusNonce })),
  advance: (dt) => {
    const { playing, frame, steps, speed } = get();
    if (!playing || steps < 2) return;
    const f = frame + dt * speed;
    if (f >= steps - 1) set({ frame: steps - 1, playing: false });
    else set({ frame: f });
  },
}));
