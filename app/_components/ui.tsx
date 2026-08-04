"use client";

import type { CSSProperties, ReactNode } from "react";
import { useEffect, useRef } from "react";
import { showErrorAlert } from "../_lib/alerts";
import { errorOf } from "../_lib/api";

export function Card({
  title,
  action,
  children,
  className = "",
}: {
  title?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`rounded-xl border border-line bg-surface ${className}`}>
      {(title || action) && (
        <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
          <h2 className="text-sm font-semibold tracking-wide uppercase text-muted">{title}</h2>
          {action}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

/**
 * Indeterminate progress mark for work already under way — a request in flight,
 * a route still resolving. Use a skeleton instead when the shape of the pending
 * content is known: it says what is coming, a spinner only says "wait".
 *
 * `currentColor` keeps it legible on every button variant.
 */
export function Spinner({ className = "size-4" }: { className?: string }) {
  return (
    <svg className={`animate-spin ${className}`} viewBox="0 0 24 24" fill="none" aria-hidden focusable="false">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="3" className="opacity-25" />
      <path
        d="M21 12a9 9 0 0 0-9-9"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
        className="opacity-90"
      />
    </svg>
  );
}

/** Centred spinner with a label, for a whole panel or route that has nothing to show yet. */
export function Loading({ label = "Loading…" }: { label?: string }) {
  return (
    <div role="status" className="flex items-center justify-center gap-3 py-10 text-sm text-muted">
      <Spinner className="size-5" />
      {label}
    </div>
  );
}

export function Button({
  children,
  onClick,
  variant = "primary",
  disabled,
  loading = false,
  type = "button",
  full,
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: "primary" | "secondary" | "danger" | "ghost";
  disabled?: boolean;
  /** This button's own action is running: shows a spinner and blocks re-submits. */
  loading?: boolean;
  type?: "button" | "submit";
  full?: boolean;
}) {
  const styles: Record<string, string> = {
    primary: "bg-accent text-white hover:opacity-90",
    secondary: "bg-surface-muted text-foreground hover:bg-line",
    danger: "bg-red-600 text-white hover:bg-red-700",
    ghost: "text-accent hover:bg-accent-soft",
  };
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      // min-h-11: comfortable target for a gloved finger on a warehouse tablet.
      className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-40 ${styles[variant]} ${full ? "w-full" : ""}`}
    >
      {loading && <Spinner />}
      {children}
    </button>
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <label className="block space-y-1.5">
      <span className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</span>
      {children}
      {hint && <span className="block text-xs text-muted">{hint}</span>}
    </label>
  );
}

export const inputClass =
  "w-full min-h-11 rounded-lg border border-line bg-surface px-3 text-sm outline-none focus:border-accent";

const TONES: Record<string, string> = {
  neutral: "bg-surface-muted text-muted",
  info: "bg-accent-soft text-accent",
  good: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
  warn: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  bad: "bg-red-500/15 text-red-600 dark:text-red-400",
};

export function Pill({ children, tone = "neutral" }: { children: ReactNode; tone?: keyof typeof TONES }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold ${TONES[tone]}`}>
      {children}
    </span>
  );
}

/** Status → colour, shared by every screen so a red pill always means the same thing. */
export function statusTone(status: string): keyof typeof TONES {
  if (["COMPLETED", "PASSED", "POSTED", "READY_PICK", "ISSUED", "RETURNED"].includes(status)) return "good";
  if (["FAILED", "CANCELLED", "QC_REJECTED", "EXCEPTION", "EXPIRED", "RESERVATION_EXPIRED"].includes(status))
    return "bad";
  if (
    [
      "PENDING_QC",
      "WAITING_FOR_QC",
      "RETEST_REQUIRED",
      "PARTIALLY_PICKED",
      "PARTIALLY_PASSED",
      "PARTIALLY_ISSUED",
      "REVIEW",
      "RETURN_PENDING",
    ].includes(status)
  )
    return "warn";
  if (["IN_PROGRESS", "IN_INSPECTION", "RESERVED", "PLANNED", "MATERIALS_REQUESTED"].includes(status)) return "info";
  return "neutral";
}

export function ExpiryBadge({ state, days }: { state: string; days?: number }) {
  const tone: keyof typeof TONES =
    state === "EXPIRED" ? "bad" : state === "EXPIRING_TODAY" ? "bad" : state === "EXPIRING_SOON" ? "warn" : "good";
  const label =
    state === "EXPIRED"
      ? `Expired${days !== undefined ? ` ${Math.abs(days)}d ago` : ""}`
      : state === "EXPIRING_TODAY"
        ? "Expires today"
        : state === "EXPIRING_SOON"
          ? `${days ?? "?"}d left`
          : `${days ?? "?"}d left`;
  return <Pill tone={tone}>{label}</Pill>;
}

/** Shows a SweetAlert2 modal when `error` is set; clears via `onDismiss` after OK. */
export function ErrorBanner({ error, onDismiss }: { error: unknown; onDismiss?: () => void }) {
  const onDismissRef = useRef(onDismiss);
  const signature = error ? `${errorOf(error).code}|${errorOf(error).message}` : null;

  useEffect(() => {
    onDismissRef.current = onDismiss;
  }, [onDismiss]);

  useEffect(() => {
    if (!error || !signature) return;
    void showErrorAlert(error).then(() => onDismissRef.current?.());
  }, [error, signature]);

  return null;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="py-8 text-center text-sm text-muted">{children}</p>;
}

/** Grey placeholder block. Sized by the caller so it matches the content it stands in for. */
export function Skeleton({ className = "", style }: { className?: string; style?: CSSProperties }) {
  return (
    <span
      aria-hidden
      style={style}
      className={`block animate-pulse rounded bg-surface-muted motion-reduce:animate-none ${className}`}
    />
  );
}

/**
 * Stands in for a list while it loads. Used instead of `Rows`, never inside it —
 * an empty `Rows` would otherwise read as "nothing here", which is a different fact.
 */
export function SkeletonRows({ rows = 3 }: { rows?: number }) {
  return (
    <div role="status" aria-label="Loading" className="divide-y divide-line">
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="flex items-center justify-between gap-3 py-3">
          <div className="min-w-0 flex-1 space-y-1.5">
            <Skeleton className="h-4 w-2/5" />
            <Skeleton className="h-3 w-3/5" />
          </div>
          <Skeleton className="h-6 w-20 shrink-0" />
        </div>
      ))}
    </div>
  );
}

/** Whole-screen placeholder for a detail page whose entity has not arrived yet. */
export function SkeletonDetail({ stats = 4, rows = 4 }: { stats?: number; rows?: number }) {
  return (
    <>
      <Skeleton className="h-8 w-2/3 max-w-sm" />
      {stats > 0 && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: stats }).map((_, index) => (
            <div key={index} className="space-y-2 rounded-lg bg-surface-muted px-3 py-2">
              <Skeleton className="h-3 w-16 bg-line" />
              <Skeleton className="h-6 w-12 bg-line" />
            </div>
          ))}
        </div>
      )}
      <Card>
        <SkeletonRows rows={rows} />
      </Card>
    </>
  );
}

export function Rows({ children }: { children: ReactNode }) {
  return <div className="divide-y divide-line">{children}</div>;
}

export function Row({ children, onClick }: { children: ReactNode; onClick?: () => void }) {
  const base = "flex items-center justify-between gap-3 py-3 text-sm";
  return onClick ? (
    <button onClick={onClick} className={`${base} w-full text-left hover:bg-surface-muted`}>
      {children}
    </button>
  ) : (
    <div className={base}>{children}</div>
  );
}

export function Stat({ label, value, tone }: { label: string; value: ReactNode; tone?: keyof typeof TONES }) {
  return (
    <div className="rounded-lg bg-surface-muted px-3 py-2">
      <p className="text-xs uppercase tracking-wide text-muted">{label}</p>
      <p className={`tabular text-lg font-semibold ${tone === "bad" ? "text-red-600 dark:text-red-400" : ""}`}>
        {value}
      </p>
    </div>
  );
}
