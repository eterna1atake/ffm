"use client";

import type { ReactNode } from "react";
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

export function Button({
  children,
  onClick,
  variant = "primary",
  disabled,
  type = "button",
  full,
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: "primary" | "secondary" | "danger" | "ghost";
  disabled?: boolean;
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
      disabled={disabled}
      // min-h-11: comfortable target for a gloved finger on a warehouse tablet.
      className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-40 ${styles[variant]} ${full ? "w-full" : ""}`}
    >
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

export function ErrorBanner({ error, onDismiss }: { error: unknown; onDismiss?: () => void }) {
  if (!error) return null;
  const info = errorOf(error);
  return (
    <div className="flex items-start justify-between gap-3 rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm">
      <div>
        <p className="font-semibold text-red-600 dark:text-red-400">{info.message}</p>
        <p className="mt-0.5 font-mono text-xs text-muted">{info.code}</p>
      </div>
      {onDismiss && (
        <button onClick={onDismiss} className="text-xs font-semibold text-muted hover:text-foreground">
          Dismiss
        </button>
      )}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="py-8 text-center text-sm text-muted">{children}</p>;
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
