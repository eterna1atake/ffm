"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "../_lib/api";

/** Navigation mirrors the bounded contexts, in the order material flows through them. */
const NAV = [
  { href: "/", label: "Dashboard", marker: "D" },
  { href: "/receiving", label: "Receiving", marker: "R" },
  { href: "/quality-control", label: "Quality Control", marker: "Q" },
  { href: "/containers", label: "Containers", marker: "C" },
  { href: "/picking", label: "FEFO Picking", marker: "P" },
  { href: "/stock-transfers", label: "Stock Transfer", marker: "T" },
  { href: "/production", label: "Production", marker: "B" },
  { href: "/cycle-count", label: "Cycle Count", marker: "N" },
  { href: "/reports/expiry", label: "Expiry Report", marker: "X" },
];

type Session = { authenticated: boolean; actor: { id: string; displayName: string; role: string } | null };

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [activeReceipt, setActiveReceipt] = useState<string | null>(null);

  useEffect(() => {
    void api<Session>("/api/auth/session").then(setSession).catch(() => setSession(null));
  }, []);

  // Reflects the "unfinished receipt" guard in the chrome, on every navigation.
  useEffect(() => {
    void api<{ active: boolean; session: { id: string } | null }>("/api/inbound/receipts/active")
      .then((result) => setActiveReceipt(result.active ? result.session!.id : null))
      .catch(() => setActiveReceipt(null));
  }, [pathname]);

  return (
    <div className="flex min-h-full flex-col lg:flex-row">
      <header className="flex items-center justify-between gap-3 border-b border-line bg-surface px-4 py-3 lg:hidden">
        <button onClick={() => setOpen((value) => !value)} className="text-sm font-semibold">
          ☰ Menu
        </button>
        <span className="font-semibold">ffm</span>
        <span className="text-xs text-muted">{session?.actor?.role ?? "—"}</span>
      </header>

      <nav
        className={`${open ? "block" : "hidden"} border-b border-line bg-surface lg:block lg:w-64 lg:shrink-0 lg:border-r lg:border-b-0`}
      >
        <div className="hidden px-5 py-5 lg:block">
          <p className="text-lg font-bold">ffm</p>
          <p className="text-xs text-muted">FEFO Warehouse</p>
        </div>

        {activeReceipt && (
          <Link
            href={`/receiving/${activeReceipt}`}
            onClick={() => setOpen(false)}
            className="mx-3 mb-2 block rounded-lg bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-700 dark:text-amber-400"
          >
            ⚠ Unfinished receipt — continue
          </Link>
        )}

        <ul className="space-y-0.5 px-3 pb-4">
          {NAV.map((item) => {
            const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  onClick={() => setOpen(false)}
                  className={`flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium ${
                    active ? "bg-accent-soft text-accent" : "text-muted hover:bg-surface-muted hover:text-foreground"
                  }`}
                >
                  <span className="grid size-6 place-items-center rounded bg-surface-muted text-[10px] font-bold">
                    {item.marker}
                  </span>
                  {item.label}
                </Link>
              </li>
            );
          })}
        </ul>

        <div className="border-t border-line px-5 py-4 text-xs text-muted">
          <p className="font-semibold text-foreground">{session?.actor?.displayName ?? "Not signed in"}</p>
          <p>{session?.actor?.role ?? "—"}</p>
        </div>
      </nav>

      <main className="flex-1 px-4 py-5 lg:px-8 lg:py-8">
        <div className="mx-auto w-full max-w-5xl space-y-5">{children}</div>
      </main>
    </div>
  );
}
