import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, CheckCircle2, CircleHelp, Info, Loader2, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from "react";
import { useToasts, useUi } from "../../store";
import type { RiskCategory } from "../../types/api";
import { RISK_COLORS } from "../../utils/risk";

type Variant = "primary" | "secondary" | "ghost" | "danger" | "signal" | "admin";
const VARIANTS: Record<Variant, string> = {
  primary: "bg-forest text-ivory hover:bg-graphite border border-forest",
  secondary: "bg-transparent text-current border border-current/25 hover:border-current/60",
  ghost: "bg-transparent text-current hover:bg-current/5 border border-transparent",
  danger: "bg-oxblood text-ivory hover:bg-[#8a3539] border border-oxblood",
  signal: "bg-burnt text-white hover:bg-[#ec6a22] border border-burnt font-semibold",
  admin: "bg-brass text-forest hover:bg-[#5fdcd2] border border-brass font-semibold",
};

export function Button({ variant = "primary", busy, className = "", children, size = "md", ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; busy?: boolean; size?: "sm" | "md" }) {
  return (
    <button
      {...rest}
      disabled={rest.disabled || busy}
      className={`inline-flex items-center justify-center gap-2 rounded-[8px] font-medium transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
        size === "sm" ? "h-8 px-3 text-[13px]" : "h-10 px-4 text-sm"} ${VARIANTS[variant]} ${className}`}
    >
      {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

export function Field({ label, hint, error, children, tip }: { label: string; hint?: string; error?: string; children: ReactNode; tip?: string }) {
  return (
    <label className="block">
      <span className="label-caps opacity-80 flex items-center gap-1">{label}{tip && <Tip text={tip} />}</span>
      <div className="mt-1">{children}</div>
      {hint && !error && <span className="mt-1 block text-xs opacity-65">{hint}</span>}
      {error && <span className="mt-1 block text-xs text-vermilion" role="alert">{error}</span>}
    </label>
  );
}

const inputCls = "field-auto h-10 px-3 text-sm";
const width = (c?: string) => (c && /(^|\s)w-/.test(c) ? "" : "w-full");
export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`${inputCls} ${width(props.className)} ${props.type === "number" ? "font-mono" : ""} ${props.className ?? ""}`} />;
}
export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={`${inputCls} ${width(props.className)} ${props.className ?? ""}`} />;
}

export function RiskBadge({ category, value }: { category: RiskCategory; value?: number }) {
  return (
    <span className="inline-flex items-center gap-1.5 font-mono text-xs">
      <span className="inline-block size-2.5 rounded-[1px]" style={{ background: RISK_COLORS[category] }} aria-hidden />
      {category}{value !== undefined && <span className="opacity-60">{value.toFixed(1)}</span>}
    </span>
  );
}

const STATUS_STYLE: Record<string, string> = {
  COMPLETED: "text-sage border-sage/50", optimal: "text-sage border-sage/50", completed: "text-sage border-sage/50", ok: "text-sage border-sage/50",
  RUNNING: "text-brass border-brass/60", QUEUED: "text-stone border-stone/60", feasible_time_limit: "text-brass border-brass/60",
  FAILED: "text-vermilion border-vermilion/60", error: "text-vermilion border-vermilion/60", failed: "text-vermilion border-vermilion/60",
  infeasible: "text-vermilion border-vermilion/60", CANCELLED: "text-stone border-stone/60", not_configured: "text-stone border-stone/60",
  success: "text-sage border-sage/50", failure: "text-vermilion border-vermilion/60", rate_limited: "text-brass border-brass/60",
};
export function StatusPill({ status }: { status: string }) {
  return <span className={`inline-block border rounded-[2px] px-1.5 py-px font-mono text-[11px] uppercase tracking-wider ${STATUS_STYLE[status] ?? "border-current/30"}`}>{status.replaceAll("_", " ")}</span>;
}

export function Tip({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <span className="relative inline-flex normal-case tracking-normal" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button type="button" aria-describedby={id} className="opacity-60 hover:opacity-100" onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}
        onClick={(e) => { e.preventDefault(); setOpen((o) => !o); }} aria-label="Explain">
        <CircleHelp className="size-3.5" />
      </button>
      {open && (
        <span id={id} role="tooltip" className="absolute z-50 left-1/2 -translate-x-1/2 top-5 w-64 rounded-[3px] bg-forest text-ivory p-2.5 text-xs leading-relaxed font-sans shadow-lg">
          {text}
        </span>
      )}
    </span>
  );
}

export function Readout({ label, value, unit, tip, tone }: { label: string; value: ReactNode; unit?: string; tip?: string; tone?: string }) {
  return (
    <div className="min-w-0">
      <div className="label-caps opacity-60 flex items-center gap-1">{label}{tip && <Tip text={tip} />}</div>
      <div className="text-lg font-semibold tabular-nums leading-tight mt-0.5 break-words" style={tone ? { color: tone } : undefined}>
        {value}{unit && <span className="text-xs opacity-60 ml-1">{unit}</span>}
      </div>
    </div>
  );
}

export function Loading({ label = "Loading" }: { label?: string }) {
  return <div className="flex items-center gap-2 py-10 justify-center opacity-70 text-sm" role="status"><Loader2 className="size-4 animate-spin" />{label}…</div>;
}

export function ErrorBox({ error, retry }: { error: unknown; retry?: () => void }) {
  const msg = error instanceof Error ? error.message : String(error);
  return (
    <div className="border border-vermilion/50 bg-vermilion/5 rounded-[8px] p-4 text-sm flex items-start gap-3" role="alert">
      <AlertTriangle className="size-4 text-vermilion mt-0.5 shrink-0" />
      <div className="flex-1">{msg}</div>
      {retry && <Button size="sm" variant="secondary" onClick={retry}>Retry</Button>}
    </div>
  );
}

export function Empty({ title, body, action }: { title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="border border-dashed border-current/25 rounded-[3px] px-6 py-10 text-center">
      <div className="font-display text-lg">{title}</div>
      {body && <p className="text-sm opacity-65 mt-1 max-w-md mx-auto">{body}</p>}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}

export function PageHeader({ kicker, title, children, sub }: { kicker: string; title: string; sub?: string; children?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4 pb-5 mb-6 border-b border-current/15">
      <div>
        <div className="label-caps opacity-55">{kicker}</div>
        <h1 className="font-display text-3xl md:text-[34px] leading-tight mt-1">{title}</h1>
        {sub && <p className="text-sm opacity-65 mt-1 max-w-2xl">{sub}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </header>
  );
}

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); prev?.focus?.(); };
  }, [open, onClose]);
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-forest/60" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
          <motion.div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} data-theme="light"
            className={`bg-paper text-ink rounded-[12px] shadow-2xl w-full ${wide ? "max-w-3xl" : "max-w-md"} max-h-[90vh] overflow-auto outline-none`}
            initial={{ y: 12 }} animate={{ y: 0 }} exit={{ y: 12 }}>
            <div className="flex items-center justify-between px-5 py-3 border-b border-ink/10">
              <h2 className="font-display text-lg">{title}</h2>
              <button onClick={onClose} aria-label="Close" className="opacity-60 hover:opacity-100"><X className="size-5" /></button>
            </div>
            <div className="p-5">{children}</div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function ConfirmDialog({ open, title, body, confirmLabel = "Confirm", danger, busy, onConfirm, onClose }:
  { open: boolean; title: string; body: ReactNode; confirmLabel?: string; danger?: boolean; busy?: boolean; onConfirm: () => void; onClose: () => void }) {
  return (
    <Modal open={open} onClose={onClose} title={title}>
      <div className="text-sm leading-relaxed">{body}</div>
      <div className="mt-6 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant={danger ? "danger" : "primary"} busy={busy} onClick={onConfirm}>{confirmLabel}</Button>
      </div>
    </Modal>
  );
}

export function Toasts() {
  const { toasts, dismiss } = useToasts();
  return (
    <div className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2 w-[min(380px,calc(100vw-2rem))]" aria-live="polite">
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div key={t.id} initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 20 }}
            className={`flex items-start gap-2 rounded-[3px] px-3 py-2.5 text-sm shadow-lg border-l-4 bg-forest text-ivory ${
              t.kind === "error" ? "border-vermilion" : t.kind === "success" ? "border-mint" : "border-brass"}`}>
            {t.kind === "error" ? <AlertTriangle className="size-4 mt-0.5 text-vermilion" /> : t.kind === "success" ? <CheckCircle2 className="size-4 mt-0.5 text-mint" /> : <Info className="size-4 mt-0.5 text-brass" />}
            <span className="flex-1">{t.text}</span>
            <button onClick={() => dismiss(t.id)} aria-label="Dismiss"><X className="size-4 opacity-60" /></button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

export function Segmented<T extends string | number>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex border border-current/20 rounded-[3px] overflow-hidden">
      {options.map((o) => (
        <button key={String(o.value)} role="radio" aria-checked={value === o.value} onClick={() => onChange(o.value)}
          className={`px-2.5 h-8 text-xs font-mono ${value === o.value ? "bg-current/15" : "hover:bg-current/5"}`}>{o.label}</button>
      ))}
    </div>
  );
}

export function ModeToggle() {
  const { technical, toggleTechnical } = useUi();
  return (
    <button onClick={toggleTechnical} className="label-caps flex items-center gap-2 opacity-75 hover:opacity-100" aria-pressed={technical}
      title="Switch between plain-language and technical detail">
      <span className={`inline-block w-7 h-3.5 rounded-full relative transition-colors ${technical ? "bg-burnt" : "bg-current/25"}`}>
        <span className={`absolute top-0.5 size-2.5 rounded-full bg-paper transition-all ${technical ? "left-4" : "left-0.5"}`} />
      </span>
      {technical ? "Technical" : "Easy"} mode
    </button>
  );
}

export function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="flex items-center justify-between mt-3 text-xs font-mono opacity-80">
      <span>{total} record{total === 1 ? "" : "s"} · page {page} / {pages}</span>
      <div className="flex gap-2">
        <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)}>Prev</Button>
        <Button size="sm" variant="secondary" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</Button>
      </div>
    </div>
  );
}
