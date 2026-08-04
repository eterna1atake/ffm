"use client";

import Image from "next/image";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { Sidebar } from "./Sidebar";
import { Skeleton } from "./ui";
import { useShellSession } from "./useShellSession";

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  // Keyed by pathname so any navigation — link click, back button, redirect — closes the drawer without an effect.
  const [openFor, setOpenFor] = useState<string | null>(null);
  const open = openFor === pathname;
  const setOpen = (value: boolean) => setOpenFor(value ? pathname : null);
  const { session, activeReceipt, sessionLoading } = useShellSession();

  return (
    <div className="min-h-full lg:pl-64">
      <header className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-line bg-surface px-4 py-3 lg:hidden">
        <button onClick={() => setOpen(true)} aria-label="Open menu" className="text-sm font-semibold">
          ☰ Menu
        </button>
        <span className="flex flex-col items-center gap-0.5">
          <Image
            src="/logo/images-removebg-preview.png"
            alt=""
            width={120}
            height={40}
            className="h-8 w-auto max-w-[6.5rem] object-contain"
          />
          <span className="text-xs font-semibold leading-none">Yakhmosi33</span>
        </span>
        {sessionLoading ? (
          <Skeleton className="h-4 w-14" />
        ) : (
          <span className="text-xs text-muted">{session?.actor?.role ?? "—"}</span>
        )}
      </header>

      {open && (
        <button
          onClick={() => setOpen(false)}
          aria-label="Close menu"
          className="fixed inset-0 z-30 bg-black/40 lg:hidden"
        />
      )}

      <Sidebar
        open={open}
        session={session}
        sessionLoading={sessionLoading}
        activeReceipt={activeReceipt}
        onNavigate={() => setOpen(false)}
      />

      <main className="px-4 py-5 lg:px-8 lg:py-8">
        <div className="mx-auto w-full max-w-5xl space-y-5">{children}</div>
      </main>
    </div>
  );
}
