"use client";

import {
  ArrowLeftRight,
  ClipboardCheck,
  LayoutDashboard,
  PackagePlus,
  ScanLine,
  Trash2,
  Warehouse,
} from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { LucideIcon } from "lucide-react";
import { Skeleton } from "./ui";
import type { ShellSession } from "./useShellSession";

const NAV: { href: string; label: string; icon: LucideIcon }[] = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard },
  { href: "/receiving", label: "Receiving", icon: PackagePlus },
  { href: "/quality-control", label: "Quality Control", icon: ClipboardCheck },
  { href: "/containers", label: "Containers", icon: Warehouse },
  { href: "/picking", label: "FEFO Picking", icon: ScanLine },
  { href: "/stock-transfers", label: "Stock Transfer", icon: ArrowLeftRight },
  { href: "/disposal", label: "Disposal", icon: Trash2 },
];

type SidebarProps = {
  /** Mobile drawer visibility; desktop is always visible. */
  open: boolean;
  session: ShellSession | null;
  sessionLoading: boolean;
  activeReceipt: string | null;
  onNavigate: () => void;
};

export function Sidebar({ open, session, sessionLoading, activeReceipt, onNavigate }: SidebarProps) {
  const pathname = usePathname();

  return (
    <aside
      className={`${open ? "fixed inset-y-0 left-0 z-40 flex w-72 max-w-[85vw] flex-col shadow-xl" : "hidden"} border-line bg-surface lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:flex lg:w-64 lg:max-w-none lg:flex-col lg:border-r lg:shadow-none`}
    >
      <div className="relative px-5 pt-6 pb-5">
        <button
          onClick={onNavigate}
          aria-label="Close menu"
          className="absolute top-4 right-4 text-sm text-muted lg:hidden"
        >
          ✕
        </button>
        <Link href="/" onClick={onNavigate} className="flex flex-col items-center gap-3 text-center">
          <Image
            src="/logo/images-removebg-preview.png"
            alt="Yakhmosi33"
            width={220}
            height={88}
            className="h-20 w-full max-w-[12rem] object-contain"
            priority
          />
          <div>
            <p className="text-lg font-bold leading-tight">Yakhmosi33</p>
            <p className="text-xs text-muted">FEFO Warehouse</p>
          </div>
        </Link>
      </div>

      {activeReceipt && (
        <Link
          href={`/receiving/${activeReceipt}`}
          onClick={onNavigate}
          className="mx-3 mb-2 block rounded-lg bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-700 dark:text-amber-400"
        >
          ⚠ Unfinished receipt — continue
        </Link>
      )}

      <ul className="flex-1 space-y-0.5 overflow-y-auto px-3 pb-4">
        {NAV.map((item) => {
          const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
          const Icon = item.icon;
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                onClick={onNavigate}
                aria-current={active ? "page" : undefined}
                className={`flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium ${
                  active ? "bg-accent-soft text-accent" : "text-muted hover:bg-surface-muted hover:text-foreground"
                }`}
              >
                <Icon
                  className={`size-[18px] shrink-0 ${active ? "text-accent" : "text-muted"}`}
                  strokeWidth={2}
                  aria-hidden
                />
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>

      <div className="border-t border-line px-5 py-4 text-xs text-muted">
        {sessionLoading ? (
          <div className="space-y-1.5">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-3 w-16" />
          </div>
        ) : (
          <>
            <p className="font-semibold text-foreground">{session?.actor?.displayName ?? "Not signed in"}</p>
            <p>{session?.actor?.role ?? "—"}</p>
          </>
        )}
      </div>
    </aside>
  );
}
