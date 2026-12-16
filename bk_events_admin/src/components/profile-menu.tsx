"use client";

import { ChevronDown, LogOut, Mail, ShieldCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth";
import { humanize } from "@/lib/format";

/** Top-right avatar: admin details and sign-out. */
export function ProfileMenu() {
  const { me, signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!me) return null;
  const name = me.full_name?.trim() || me.email || "Admin";
  const initials = name
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("");

  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label="Account menu" className="flex items-center gap-2 rounded-full py-1 pr-2 pl-1 hover:bg-zinc-100 dark:hover:bg-zinc-800">
        <span className="grid size-8 place-items-center rounded-full bg-gradient-to-br from-indigo-600 to-indigo-800 text-xs font-semibold text-white">{initials}</span>
        <span className="hidden max-w-[10rem] truncate text-sm font-medium sm:block">{name}</span>
        <ChevronDown className="hidden size-4 text-zinc-400 sm:block" aria-hidden />
      </button>
      {open && (
        <div className="absolute right-0 z-40 mt-2 w-72 overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-xl dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex items-center gap-3 bg-gradient-to-br from-indigo-700 to-indigo-900 px-4 py-4 text-white">
            <span className="grid size-11 place-items-center rounded-full bg-white/15 text-sm font-semibold ring-2 ring-white/30">{initials}</span>
            <div className="min-w-0">
              <div className="truncate font-semibold">{name}</div>
              <div className="truncate text-xs text-white/75">{me.roles.map(humanize).join(", ") || "Admin"}</div>
            </div>
          </div>
          <dl className="space-y-2 px-4 py-3 text-sm">
            {me.email && (
              <div className="flex items-center gap-2 text-zinc-600 dark:text-zinc-300">
                <Mail className="size-4 shrink-0 text-zinc-400" aria-hidden />
                <span className="truncate">{me.email}</span>
              </div>
            )}
            <div className="flex items-center gap-2 text-zinc-600 dark:text-zinc-300">
              <ShieldCheck className="size-4 shrink-0 text-zinc-400" aria-hidden />
              <span>{me.permissions.length} permissions</span>
            </div>
          </dl>
          <div className="border-t border-zinc-100 p-2 dark:border-zinc-800">
            <button onClick={signOut} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/50">
              <LogOut className="size-4" aria-hidden /> Log out
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
