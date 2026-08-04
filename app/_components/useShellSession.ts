"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "../_lib/api";

export type ShellSession = {
  authenticated: boolean;
  actor: { id: string; displayName: string; role: string } | null;
};

/** Chrome-level state shared by the mobile header and the sidebar. */
export function useShellSession() {
  const pathname = usePathname();
  const [session, setSession] = useState<ShellSession | null>(null);
  const [activeReceipt, setActiveReceipt] = useState<string | null>(null);
  // "Not signed in" is a claim, not a placeholder — the chrome waits for the answer.
  const [sessionLoading, setSessionLoading] = useState(true);

  useEffect(() => {
    void api<ShellSession>("/api/auth/session")
      .then(setSession)
      .catch(() => setSession(null))
      .finally(() => setSessionLoading(false));
  }, []);

  // Reflects the "unfinished receipt" guard in the chrome, on every navigation.
  useEffect(() => {
    void api<{ active: boolean; session: { id: string } | null }>("/api/inbound/receipts/active")
      .then((result) => setActiveReceipt(result.active ? result.session!.id : null))
      .catch(() => setActiveReceipt(null));
  }, [pathname]);

  return { session, activeReceipt, sessionLoading };
}
