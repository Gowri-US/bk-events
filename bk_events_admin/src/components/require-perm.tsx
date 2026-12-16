"use client";

import type { ReactNode } from "react";
import { useAuth } from "@/lib/auth";

/** Hides a page or control unless the admin holds the permission (the API enforces it regardless). */
export function RequirePerm({ perm, children, fallback = <p className="text-sm text-zinc-500">You don&apos;t have access to this page.</p> }: { perm: string; children: ReactNode; fallback?: ReactNode }) {
  const { can } = useAuth();
  return <>{can(perm) ? children : fallback}</>;
}
