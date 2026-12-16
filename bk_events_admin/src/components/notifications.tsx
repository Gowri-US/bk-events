"use client";

import { useQuery } from "@tanstack/react-query";
import { Bell, BellRing, CalendarCheck, Store, UserPlus, Volume2, VolumeX, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { cx, StatusBadge } from "@/components/ui";
import { get } from "@/lib/api";
import { ago } from "@/lib/format";

type Item = { id: string; kind: "vendor" | "customer" | "booking"; title: string; body: string; status: string | null; href: string; at: string };
type Feed = { data: Item[]; now: string };

const SEEN_KEY = "bk-admin-notif-seen";
const SOUND_KEY = "bk-admin-notif-sound";
const POLL_MS = 15_000;

const store = {
  get(k: string) {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set(k: string, v: string) {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* private mode */
    }
  },
};

/** Short two-note chime made with Web Audio (no sound file to ship). Browsers allow it after the first click on the page. */
function chime() {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    const t0 = ctx.currentTime;
    [880, 1318.5].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t0 + i * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.18, t0 + i * 0.14 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.14 + 0.35);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t0 + i * 0.14);
      osc.stop(t0 + i * 0.14 + 0.4);
    });
    setTimeout(() => ctx.close(), 1000);
  } catch {
    /* audio unavailable */
  }
}

const ICON = { vendor: Store, customer: UserPlus, booking: CalendarCheck };
const TONE = {
  vendor: "bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300",
  customer: "bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300",
  booking: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300",
};

/**
 * Admin alerts for new vendor sign-ups, customers and bookings. Polls /admin/activity every 15 s while the console
 * is open; anything newer than the previous poll pops a toast (+ chime, + desktop notification when the tab is hidden
 * and the admin allowed it). "Read" state is per browser.
 */
export function NotificationBell() {
  const [open, setOpen] = useState(false);
  // Mounted only after the client-side auth check (never server-rendered), so reading storage here is safe.
  const [seen, setSeen] = useState<number>(() => {
    const s = Number(store.get(SEEN_KEY));
    return Number.isFinite(s) && s > 0 ? s : Date.now() - 24 * 3_600_000;
  });
  const [sound, setSound] = useState(() => store.get(SOUND_KEY) !== "off");
  const [toasts, setToasts] = useState<Item[]>([]);
  const [perm, setPerm] = useState<NotificationPermission | "unsupported">(() => (typeof Notification === "undefined" ? "unsupported" : Notification.permission));
  const known = useRef<Set<string> | null>(null);
  const panel = useRef<HTMLDivElement>(null);

  const { data } = useQuery({
    queryKey: ["admin-activity"],
    queryFn: () => get<Feed>("/admin/activity"),
    refetchInterval: POLL_MS,
    refetchIntervalInBackground: true,
    staleTime: 0,
  });
  const items = data?.data ?? [];

  const dismiss = useCallback((id: string) => setToasts((t) => t.filter((x) => x.id !== id)), []);

  // Toast only what arrived after the first load (not the backlog).
  useEffect(() => {
    if (!data) return;
    if (!known.current) {
      known.current = new Set(data.data.map((i) => i.id));
      return;
    }
    const fresh = data.data.filter((i) => !known.current!.has(i.id));
    if (!fresh.length) return;
    fresh.forEach((i) => known.current!.add(i.id));
    setToasts((t) => [...fresh.slice(0, 3), ...t].slice(0, 4));
    fresh.slice(0, 3).forEach((i) => setTimeout(() => dismiss(i.id), 8000));
    if (sound) chime();
    if (document.hidden && perm === "granted") {
      for (const i of fresh.slice(0, 3)) new Notification(i.title, { body: i.body, tag: i.id });
    }
  }, [data, sound, perm, dismiss]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !panel.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const unread = items.filter((i) => new Date(i.at).getTime() > seen).length;
  const markRead = () => {
    const now = data ? new Date(data.now).getTime() : Date.now();
    setSeen(now);
    store.set(SEEN_KEY, String(now));
  };
  const toggleSound = () => {
    setSound((s) => {
      store.set(SOUND_KEY, s ? "off" : "on");
      if (!s) chime();
      return !s;
    });
  };

  return (
    <>
      <div className="relative" ref={panel}>
        <button
          onClick={() => setOpen((o) => !o)}
          aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
          aria-expanded={open}
          className="relative grid size-9 place-items-center rounded-full text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
        >
          {unread ? <BellRing className="size-[18px]" aria-hidden /> : <Bell className="size-[18px]" aria-hidden />}
          {unread > 0 && (
            <span className="absolute -top-0.5 -right-0.5 grid min-w-[18px] place-items-center rounded-full bg-red-600 px-1 text-[10px] leading-[18px] font-semibold text-white ring-2 ring-white dark:ring-zinc-950">
              {unread > 99 ? "99+" : unread}
            </span>
          )}
        </button>
        {open && (
          <div className="absolute right-0 z-40 mt-2 w-[22rem] max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-xl dark:border-zinc-800 dark:bg-zinc-900">
            <div className="flex items-center justify-between border-b border-zinc-100 px-4 py-3 dark:border-zinc-800">
              <span className="text-sm font-semibold">Notifications</span>
              <div className="flex items-center gap-1">
                <button onClick={toggleSound} className="rounded p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800" aria-label={sound ? "Mute sound" : "Turn sound on"} title={sound ? "Mute sound" : "Turn sound on"}>
                  {sound ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />}
                </button>
                {unread > 0 && (
                  <button onClick={markRead} className="rounded px-2 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-50 dark:text-indigo-300 dark:hover:bg-indigo-950">
                    Mark all read
                  </button>
                )}
              </div>
            </div>
            {perm === "default" && (
              <button
                onClick={async () => setPerm(await Notification.requestPermission())}
                className="w-full border-b border-zinc-100 bg-indigo-50/60 px-4 py-2 text-left text-xs text-indigo-800 hover:bg-indigo-50 dark:border-zinc-800 dark:bg-indigo-950/40 dark:text-indigo-200"
              >
                Turn on desktop alerts — get notified even when this tab is in the background.
              </button>
            )}
            <ul className="max-h-[60vh] overflow-y-auto">
              {items.length === 0 && <li className="px-4 py-8 text-center text-sm text-zinc-500">No new activity in the last 7 days.</li>}
              {items.map((i) => {
                const Icon = ICON[i.kind];
                const isNew = new Date(i.at).getTime() > seen;
                return (
                  <li key={i.id}>
                    <Link href={i.href} onClick={() => setOpen(false)} className={cx("flex gap-3 px-4 py-3 hover:bg-zinc-50 dark:hover:bg-zinc-800/60", isNew && "bg-indigo-50/50 dark:bg-indigo-950/30")}>
                      <span className={cx("grid size-8 shrink-0 place-items-center rounded-full", TONE[i.kind])}>
                        <Icon className="size-4" aria-hidden />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <span className="truncate text-sm font-medium">{i.title}</span>
                          {isNew && <span className="size-2 shrink-0 rounded-full bg-indigo-600" aria-label="unread" />}
                        </span>
                        <span className="block truncate text-xs text-zinc-500">{i.body}</span>
                        <span className="mt-1 flex items-center gap-2 text-[11px] text-zinc-400">
                          {ago(i.at)} {i.status && <StatusBadge status={i.status} />}
                        </span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>

      <div aria-live="polite" className="pointer-events-none fixed top-16 right-4 z-50 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2">
        {toasts.map((i) => {
          const Icon = ICON[i.kind];
          return (
            <div key={i.id} className="animate-toast-in pointer-events-auto flex gap-3 rounded-xl border border-zinc-200 bg-white p-3 shadow-lg dark:border-zinc-700 dark:bg-zinc-900">
              <span className={cx("grid size-9 shrink-0 place-items-center rounded-full", TONE[i.kind])}>
                <Icon className="size-4" aria-hidden />
              </span>
              <Link href={i.href} onClick={() => dismiss(i.id)} className="min-w-0 flex-1">
                <span className="block text-sm font-semibold">{i.title}</span>
                <span className="block truncate text-xs text-zinc-500">{i.body}</span>
              </Link>
              <button onClick={() => dismiss(i.id)} aria-label="Dismiss" className="self-start rounded p-0.5 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200">
                <X className="size-4" />
              </button>
            </div>
          );
        })}
      </div>
    </>
  );
}
