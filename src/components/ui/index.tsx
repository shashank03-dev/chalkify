// Shared UI parts. One look for every screen: buttons, fields, cards, badges, keycaps and loaders.
// Class helpers are exported too, so links can look like buttons without a wrapper element.
import { forwardRef, type ButtonHTMLAttributes, type HTMLAttributes, type ReactNode } from "react";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "success";
export type ButtonSize = "sm" | "md" | "lg";

const BASE =
  "inline-flex shrink-0 select-none items-center justify-center gap-2 whitespace-nowrap rounded-[10px] font-medium transition-[background-color,border-color,color,box-shadow,transform] duration-150 active:translate-y-px disabled:pointer-events-none disabled:opacity-50";
const VARIANT: Record<ButtonVariant, string> = {
  primary: "bg-primary-solid text-on-primary shadow-sm hover:bg-primary-solid-hover",
  secondary: "border border-border-strong bg-surface text-ink shadow-sm hover:border-muted/60 hover:bg-surface-2",
  ghost: "text-ink-2 hover:bg-surface-2 hover:text-ink",
  danger: "bg-danger text-white shadow-sm hover:brightness-110",
  success: "bg-success text-white shadow-sm hover:brightness-110",
};
const SIZE: Record<ButtonSize, string> = {
  sm: "h-8 px-3 text-[13px] [&_svg]:size-4",
  md: "h-10 px-4 text-sm [&_svg]:size-4",
  lg: "h-12 px-5 text-[15px] [&_svg]:size-[18px]",
};

export function buttonClass(variant: ButtonVariant = "secondary", size: ButtonSize = "md", extra = ""): string {
  return `${BASE} ${VARIANT[variant]} ${SIZE[size]}${extra ? ` ${extra}` : ""}`;
}

/** Square icon button; always pass an aria-label. */
export function iconButtonClass(size: ButtonSize = "md", extra = ""): string {
  const box = size === "sm" ? "size-8" : size === "lg" ? "size-12" : "size-9";
  return `${BASE} ${VARIANT.ghost} ${box} [&_svg]:size-[18px]${extra ? ` ${extra}` : ""}`;
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Shows a spinner in place of the leading icon and disables the button. */
  busy?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button({ variant = "secondary", size = "md", busy, className, children, disabled, ...rest }, ref) {
  return (
    <button ref={ref} {...rest} disabled={disabled || busy} aria-busy={busy || undefined} className={buttonClass(variant, size, className)}>
      {busy && <Spinner />}
      {children}
    </button>
  );
});

export const inputClass =
  "block w-full rounded-[10px] border border-border-strong bg-surface px-3 text-[15px] text-ink shadow-sm outline-none transition-[border-color,box-shadow] placeholder:text-muted/80 hover:border-muted/60 focus:border-primary focus:shadow-[0_0_0_3px_var(--c-primary-soft)] aria-[invalid=true]:border-danger disabled:opacity-60";
export const inputSize = "h-11";

/** A labelled control. The label wraps the control, so getByLabel and clicks on the label both work. */
export function Field({ label, hint, error, children, className = "" }: { label: ReactNode; hint?: ReactNode; error?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1.5 block text-[13px] font-medium text-ink-2">{label}</span>
      {children}
      {hint && !error && <span className="mt-1.5 block text-xs text-muted">{hint}</span>}
      {error && <span className="mt-1.5 block text-xs text-danger">{error}</span>}
    </label>
  );
}

export function Card({ className = "", ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div {...rest} className={`rounded-2xl border border-border bg-surface shadow-sm ${className}`} />;
}

export type Tone = "neutral" | "primary" | "accent" | "success" | "danger";
const TONE: Record<Tone, string> = {
  neutral: "bg-surface-2 text-ink-2",
  primary: "bg-primary-soft text-primary",
  accent: "bg-accent-soft text-accent-ink",
  success: "bg-success-soft text-success",
  danger: "bg-danger-soft text-danger",
};
const DOT: Record<Tone, string> = { neutral: "bg-muted", primary: "bg-primary", accent: "bg-accent", success: "bg-success", danger: "bg-danger" };

export function badgeClass(tone: Tone = "neutral", extra = ""): string {
  return `inline-flex h-6 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-xs font-medium ${TONE[tone]}${extra ? ` ${extra}` : ""}`;
}

export function Badge({ tone = "neutral", dot, pulse, className = "", children, ...rest }: HTMLAttributes<HTMLSpanElement> & { tone?: Tone; dot?: boolean; pulse?: boolean }) {
  return (
    <span {...rest} className={badgeClass(tone, className)}>
      {dot && <span aria-hidden className={`size-1.5 rounded-full ${DOT[tone]} ${pulse ? "chalk-pulse" : ""}`} />}
      {children}
    </span>
  );
}

export function Kbd({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <kbd className={`inline-flex h-6 min-w-6 items-center justify-center rounded-md border border-border-strong border-b-2 bg-surface px-1.5 font-mono text-[11px] font-medium text-ink-2 ${className}`}>
      {children}
    </kbd>
  );
}

export function Spinner({ className = "" }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className={`chalk-spin size-4 shrink-0 ${className}`} fill="none">
      <circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeOpacity="0.2" strokeWidth="1.5" />
      <path d="M14.25 8A6.25 6.25 0 0 0 8 1.75" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

/** Full-area loading state: a spinner and a line, centered, announced politely. */
export function Loading({ label, className = "" }: { label: string; className?: string }) {
  return (
    <div aria-live="polite" aria-busy="true" className={`flex min-h-[40vh] flex-1 items-center justify-center gap-2.5 p-6 text-sm text-muted ${className}`}>
      <Spinner />
      <span>{label}</span>
    </div>
  );
}

/** A whole page still loading (a client-only page, or the account check before it): never a blank screen. */
export function PageLoading({ label }: { label: string }) {
  return (
    <div role="status" data-testid="page-loading" className="fixed inset-0 z-10 flex bg-paper">
      <Loading label={label} />
    </div>
  );
}

/** Empty or not-found state with an optional action. */
export function EmptyState({ icon, title, body, action, className = "" }: { icon?: ReactNode; title: ReactNode; body?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={`flex flex-col items-center rounded-2xl border border-dashed border-border-strong px-6 py-12 text-center ${className}`}>
      {icon && <div className="mb-4 grid size-11 place-items-center rounded-xl bg-surface-2 text-muted [&_svg]:size-5">{icon}</div>}
      <p className="font-display text-lg font-semibold">{title}</p>
      {body && <p className="mt-1.5 max-w-sm text-sm text-muted">{body}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
