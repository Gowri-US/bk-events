"use client";

import { ArrowLeft, BadgePercent, BellRing, BarChart3, GalleryHorizontal, CalendarCheck, FileSpreadsheet, FileText, FolderTree, GitCompareArrows, KeyRound, LayoutList, LifeBuoy, Menu, Percent, ReceiptIndianRupee, Scale, Settings, ShieldCheck, Store, Users, Wallet, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { NotificationBell } from "@/components/notifications";
import { ProfileMenu } from "@/components/profile-menu";
import { ThemeToggle } from "@/components/theme";
import { cx, Loading } from "@/components/ui";
import { AuthProvider, useAuth } from "@/lib/auth";

/** Sidebar entries; each is shown only when the admin holds its permission (docs/12 RBAC). */
const NAV = [
  {
    group: "Overview",
    items: [{ href: "/", label: "Dashboard", icon: BarChart3, perm: "dashboard:read" }],
  },
  {
    group: "Marketplace",
    items: [
      { href: "/vendors", label: "Vendors", icon: Store, perm: "vendor:read" },
      { href: "/services", label: "Listings", icon: LayoutList, perm: "service:moderate" },
      { href: "/categories", label: "Categories", icon: FolderTree, perm: "category:write" },
      { href: "/banners", label: "Banners", icon: GalleryHorizontal, perm: "content:write" },
      { href: "/push", label: "Push notifications", icon: BellRing, perm: "content:write" },
      { href: "/bookings", label: "Bookings", icon: CalendarCheck, perm: "booking:read" },
      { href: "/customers", label: "Customers", icon: Users, perm: "customer:read" },
    ],
  },
  {
    group: "Finance",
    items: [
      { href: "/payments", label: "Payments", icon: ReceiptIndianRupee, perm: "payment:read" },
      { href: "/commissions", label: "Commission / Subscription", icon: Percent, perm: "commission:write" },
      { href: "/payouts", label: "Payouts", icon: Wallet, perm: "payment:read" },
      { href: "/reconciliation", label: "Reconciliation", icon: GitCompareArrows, perm: "payment:read" },
      { href: "/invoices", label: "Invoices", icon: FileText, perm: "payment:read" },
      { href: "/coupons", label: "Coupons", icon: BadgePercent, perm: "content:write" },
      { href: "/reports", label: "Reports", icon: FileSpreadsheet, perm: "report:read" },
    ],
  },
  {
    group: "Care",
    items: [
      { href: "/disputes", label: "Disputes", icon: Scale, perm: "dispute:resolve" },
      { href: "/tickets", label: "Support", icon: LifeBuoy, perm: "support:manage" },
    ],
  },
  {
    group: "Access",
    items: [
      { href: "/admin-users", label: "Admin users", icon: ShieldCheck, perm: "admin:manage" },
      { href: "/roles", label: "Roles", icon: KeyRound, perm: "admin:manage" },
      { href: "/settings", label: "Settings", icon: Settings, perm: "settings:write" },
    ],
  },
];

export default function ConsoleLayout({ children }: { children: ReactNode }) {
  return (
    <AuthProvider>
      <Shell>{children}</Shell>
    </AuthProvider>
  );
}

function Brand() {
  return (
    <div className="flex items-center gap-2.5">
      <span className="grid size-9 place-items-center rounded-xl bg-gradient-to-br from-gold-400 to-gold-500 text-sm font-black text-indigo-950 shadow-md shadow-black/20">BK</span>
      <span className="leading-tight">
        <span className="block text-[15px] font-semibold text-white">BK Events</span>
        <span className="block text-[11px] tracking-wide text-indigo-200/80 uppercase">Admin console</span>
      </span>
    </div>
  );
}

function Shell({ children }: { children: ReactNode }) {
  const { me, loading, can } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!loading && !me) router.replace("/login");
  }, [loading, me, router]);

  if (!me) return <Loading />;

  // A page opened directly (bookmark, new tab) has nothing to go back to: go one level up instead.
  const goBack = () => {
    if (window.history.length > 1) router.back();
    else router.push(pathname.split("/").filter(Boolean).length > 1 ? pathname.slice(0, pathname.lastIndexOf("/")) : "/");
  };

  const groups = NAV.map((g) => ({ ...g, items: g.items.filter((n) => can(n.perm)) })).filter((g) => g.items.length);
  const active = (href: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href));
  const current = NAV.flatMap((g) => g.items).find((n) => active(n.href));

  return (
    <div className="min-h-screen lg:flex">
      {open && <div className="fixed inset-0 z-30 bg-black/40 lg:hidden" onClick={() => setOpen(false)} aria-hidden />}
      <aside
        className={cx(
          "fixed inset-y-0 left-0 z-40 flex w-60 shrink-0 flex-col bg-gradient-to-b from-indigo-950 via-[#3a0d1f] to-[#1d0710] transition-transform lg:sticky lg:top-0 lg:h-screen lg:translate-x-0",
          open ? "translate-x-0" : "-translate-x-full",
        )}
      >
        <div className="flex items-center justify-between px-4 pt-4 pb-3">
          <Brand />
          <button className="text-white/70 lg:hidden" aria-label="Close menu" onClick={() => setOpen(false)}>
            <X className="size-5" />
          </button>
        </div>
        <nav className="no-scrollbar flex-1 overflow-y-auto px-3 pb-4" aria-label="Main">
          {groups.map((g) => (
            <div key={g.group} className="mt-2.5 first:mt-1">
              <div className="px-2 pb-1 text-[10px] font-semibold tracking-wider text-indigo-200/50 uppercase">{g.group}</div>
              {g.items.map(({ href, label, icon: Icon }) => (
                <Link
                  key={href}
                  href={href}
                  onClick={() => setOpen(false)}
                  aria-current={active(href) ? "page" : undefined}
                  className={cx(
                    "group flex items-center gap-2.5 rounded-lg px-2.5 py-[7px] text-[13px] transition-colors",
                    active(href) ? "bg-white/12 font-medium text-white shadow-inner shadow-white/5 ring-1 ring-white/10" : "text-indigo-100/75 hover:bg-white/6 hover:text-white",
                  )}
                >
                  <Icon className={cx("size-4 shrink-0", active(href) ? "text-gold-400" : "text-indigo-200/60 group-hover:text-indigo-100")} aria-hidden />
                  {label}
                </Link>
              ))}
            </div>
          ))}
        </nav>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-zinc-200/80 bg-white/80 px-4 backdrop-blur-md md:px-6 dark:border-zinc-800 dark:bg-zinc-950/80">
          <button className="text-zinc-600 lg:hidden dark:text-zinc-300" aria-label="Open menu" onClick={() => setOpen(true)}>
            <Menu className="size-5" />
          </button>
          {pathname !== "/" && (
            <button
              onClick={goBack}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 px-2.5 py-1.5 text-sm font-medium text-zinc-700 transition-colors hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              <ArrowLeft className="size-4" aria-hidden /> Back
            </button>
          )}
          <div className="min-w-0 flex-1 truncate text-sm text-zinc-500">
            <span className="hidden sm:inline">BK Events / </span>
            <span className="font-medium text-zinc-800 dark:text-zinc-200">{current?.label ?? "Admin"}</span>
          </div>
          <div className="flex items-center gap-1">
            <ThemeToggle />
            {can("dashboard:read") && <NotificationBell />}
            <span className="mx-1 h-6 w-px bg-zinc-200 dark:bg-zinc-800" aria-hidden />
            <ProfileMenu />
          </div>
        </header>
        <main className="mx-auto w-full max-w-[1400px] min-w-0 flex-1 p-4 md:p-6 lg:p-8">{children}</main>
      </div>
    </div>
  );
}
