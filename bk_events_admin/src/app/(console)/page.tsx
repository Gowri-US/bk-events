"use client";

import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowDownRight, ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { RequirePerm } from "@/components/require-perm";
import { Card, cx, Empty, ErrorBox, Input, Label, Loading, PageHeader, Table, Td } from "@/components/ui";
import { get, type Money } from "@/lib/api";
import { ago, humanize, rupees } from "@/lib/format";

type Tile<T = number> = { value: T; previous: T; delta_pct: number | null };
type Dashboard = {
  tiles: {
    new_customers: Tile; new_vendors: Tile; bookings_requested: Tile; bookings_confirmed: Tile; bookings_cancelled: Tile;
    gross_booking_value: Tile<Money>; commission_revenue: Tile<Money>; fee_revenue: Tile<Money>; refunds_paid: Tile<Money>;
    conversion_pct: Tile<number | null>;
  };
  platform: {
    customers: number;
    vendors: { total: number; active: number; pending_approval: number };
    services: { published: number; pending_review: number };
    vendor_payable_outstanding: Money;
    payouts_in_progress: { count: number; amount: Money };
  };
  trends: { date: string; requested: number; confirmed: number; gbv_minor: number }[];
  bookings_by_category: { category_id: string; name: string; bookings: number; gbv: Money }[];
  top_cities: { city_id: string; name: string; bookings: number; gbv: Money }[];
  queues: {
    vendor_approvals: { id: string; name: string; status: string; waiting_since: string }[];
    service_reviews: { id: string; title: string; waiting_since: string }[];
    disputes: { id: string; booking_code: string; reason: string; opened_at: string }[];
    alerts: { failed_refunds: number; failed_payouts: number; webhook_errors: number; overdue_tickets: number };
  };
};

const istToday = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() + 5.5 * 3_600_000 - n * 86_400_000).toISOString().slice(0, 10);

export default function DashboardPage() {
  return (
    <RequirePerm perm="dashboard:read">
      <DashboardView />
    </RequirePerm>
  );
}

function DashboardView() {
  const [from, setFrom] = useState(daysAgo(29));
  const [to, setTo] = useState(istToday());
  const { data, error, isLoading } = useQuery({ queryKey: ["dashboard", from, to], queryFn: () => get<Dashboard>("/admin/dashboard", { from, to }) });

  return (
    <>
      <PageHeader
        title="Dashboard"
        sub="Change is compared with the previous period of the same length."
        actions={
          <div className="flex gap-2">
            <Label text="From"><Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Label>
            <Label text="To"><Input type="date" value={to} min={from} max={istToday()} onChange={(e) => setTo(e.target.value)} /></Label>
          </div>
        }
      />
      <ErrorBox error={error} />
      {isLoading || !data ? <Loading /> : <Body d={data} />}
    </>
  );
}

function Body({ d }: { d: Dashboard }) {
  const t = d.tiles;
  const a = d.queues.alerts;
  const alerts = [
    [a.failed_refunds, "failed refunds"],
    [a.failed_payouts, "failed payouts"],
    [a.webhook_errors, "payment webhook errors"],
    [a.overdue_tickets, "support tickets past SLA"],
  ].filter(([n]) => (n as number) > 0) as [number, string][];

  return (
    <div className="space-y-6">
      {alerts.length > 0 && (
        <div role="alert" className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
          <AlertTriangle className="size-4" aria-hidden /> <span className="font-medium">Needs attention:</span>
          {alerts.map(([n, label]) => <span key={label}>{n} {label}</span>)}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Gross booking value" tile={t.gross_booking_value} />
        <Stat label="Commission revenue" tile={t.commission_revenue} />
        <Stat label="Fee revenue" tile={t.fee_revenue} />
        <Stat label="Refunds paid" tile={t.refunds_paid} inverse />
        <Stat label="Conversion" tile={t.conversion_pct} suffix="%" />
        <Stat label="Bookings requested" tile={t.bookings_requested} />
        <Stat label="Bookings confirmed" tile={t.bookings_confirmed} />
        <Stat label="Bookings cancelled" tile={t.bookings_cancelled} inverse />
        <Stat label="New customers" tile={t.new_customers} />
        <Stat label="New vendors" tile={t.new_vendors} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Bookings per day">
          {d.trends.length ? <BookingsChart rows={d.trends} /> : <Empty text="No bookings in this period" />}
        </Card>
        <Card title="Gross booking value per day">
          {d.trends.length ? <GbvChart rows={d.trends} /> : <Empty text="No bookings in this period" />}
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Platform">
          <ul className="space-y-2 text-sm">
            <Row k="Customers" v={d.platform.customers.toLocaleString("en-IN")} />
            <Row k="Vendors (active / total)" v={`${d.platform.vendors.active} / ${d.platform.vendors.total}`} />
            <Row k="Services published" v={d.platform.services.published} />
            <Row k="Owed to vendors" v={d.platform.vendor_payable_outstanding.formatted} />
            <Row k="Payouts in progress" v={`${d.platform.payouts_in_progress.count} · ${d.platform.payouts_in_progress.amount.formatted}`} />
          </ul>
        </Card>
        <Card title="By category">
          <Ranked rows={d.bookings_by_category.map((r) => ({ id: r.category_id, name: r.name, bookings: r.bookings, gbv: r.gbv.formatted }))} />
        </Card>
        <Card title="Top cities">
          <Ranked rows={d.top_cities.map((r) => ({ id: r.city_id, name: r.name, bookings: r.bookings, gbv: r.gbv.formatted }))} />
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title={`Vendor approvals (${d.platform.vendors.pending_approval})`} actions={<Link href="/vendors" className="text-xs text-indigo-600 hover:underline">Open queue</Link>}>
          {d.queues.vendor_approvals.length ? (
            <ul className="divide-y divide-zinc-100 text-sm dark:divide-zinc-800">
              {d.queues.vendor_approvals.map((v) => (
                <li key={v.id} className="flex justify-between gap-2 py-2">
                  <Link href={`/vendors/${v.id}`} className="truncate hover:underline">{v.name}</Link>
                  <span className="shrink-0 text-zinc-500">{humanize(v.status)} · {ago(v.waiting_since)}</span>
                </li>
              ))}
            </ul>
          ) : <Empty text="Queue is clear" />}
        </Card>
        <Card title={`Listings awaiting review (${d.platform.services.pending_review})`} actions={<Link href="/services" className="text-xs text-indigo-600 hover:underline">Open queue</Link>}>
          {d.queues.service_reviews.length ? (
            <ul className="divide-y divide-zinc-100 text-sm dark:divide-zinc-800">
              {d.queues.service_reviews.map((s) => (
                <li key={s.id} className="flex justify-between gap-2 py-2"><Link href={`/services/${s.id}`} className="truncate hover:underline">{s.title}</Link><span className="shrink-0 text-zinc-500">{ago(s.waiting_since)}</span></li>
              ))}
            </ul>
          ) : <Empty text="Queue is clear" />}
        </Card>
        <Card title="Open disputes">
          {d.queues.disputes.length ? (
            <ul className="divide-y divide-zinc-100 text-sm dark:divide-zinc-800">
              {d.queues.disputes.map((x) => (
                <li key={x.id} className="flex justify-between gap-2 py-2"><Link href={`/disputes/${x.id}`} className="hover:underline">{x.booking_code} · {humanize(x.reason)}</Link><span className="shrink-0 text-zinc-500">{ago(x.opened_at)}</span></li>
              ))}
            </ul>
          ) : <Empty text="No open disputes" />}
        </Card>
      </div>
    </div>
  );
}

function Stat({ label, tile, suffix = "", inverse }: { label: string; tile: Tile<number | null> | Tile<Money>; suffix?: string; inverse?: boolean }) {
  const show = (v: number | null | Money) => (v === null ? "—" : typeof v === "object" ? v.formatted : `${v.toLocaleString("en-IN")}${suffix}`);
  const delta = tile.delta_pct;
  const good = delta !== null && (inverse ? delta < 0 : delta > 0);
  return (
    <div className="rounded-lg border border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900">
      <div className="text-xs text-zinc-500">{label}</div>
      <div className="mt-1 text-lg font-semibold tabular-nums">{show(tile.value)}</div>
      <div className="mt-0.5 flex items-center gap-1 text-xs text-zinc-500">
        {delta !== null && delta !== 0 && (
          <span className={cx("inline-flex items-center font-medium", good ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400")}>
            {delta > 0 ? <ArrowUpRight className="size-3" aria-label="up" /> : <ArrowDownRight className="size-3" aria-label="down" />}
            {Math.abs(delta)}%
          </span>
        )}
        <span>prev {show(tile.previous)}</span>
      </div>
    </div>
  );
}

const axis = { stroke: "var(--chart-grid)", tick: { fill: "var(--chart-text)", fontSize: 11 }, tickLine: false };
const tooltipStyle = { contentStyle: { background: "var(--background)", border: "1px solid var(--chart-grid)", borderRadius: 6, fontSize: 12 }, labelStyle: { color: "var(--foreground)" } };
const shortDate = (s: string) => new Date(`${s}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short" });

function BookingsChart({ rows }: { rows: Dashboard["trends"] }) {
  return (
    <div className="h-56" role="img" aria-label="Bookings requested and confirmed per day">
      <ResponsiveContainer>
        <LineChart data={rows} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
          <XAxis dataKey="date" tickFormatter={shortDate} {...axis} minTickGap={24} />
          <YAxis allowDecimals={false} {...axis} axisLine={false} />
          <Tooltip labelFormatter={(l) => shortDate(String(l))} {...tooltipStyle} />
          <Legend wrapperStyle={{ fontSize: 12, color: "var(--chart-text)" }} />
          <Line name="Requested" dataKey="requested" stroke="var(--series-1)" strokeWidth={2} dot={false} activeDot={{ r: 4 }} />
          <Line name="Confirmed" dataKey="confirmed" stroke="var(--series-2)" strokeWidth={2} dot={false} activeDot={{ r: 4 }} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

function GbvChart({ rows }: { rows: Dashboard["trends"] }) {
  return (
    <div className="h-56" role="img" aria-label="Gross booking value per day">
      <ResponsiveContainer>
        <BarChart data={rows} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
          <XAxis dataKey="date" tickFormatter={shortDate} {...axis} minTickGap={24} />
          <YAxis tickFormatter={(v: number) => (v >= 10_000_000 ? `₹${Math.round(v / 10_000_000)}L` : v >= 100_000 ? `₹${Math.round(v / 100_000)}k` : rupees(v))} {...axis} axisLine={false} />
          <Tooltip labelFormatter={(l) => shortDate(String(l))} formatter={(v) => [rupees(Number(v)), "GBV"]} cursor={{ fill: "var(--chart-grid)", opacity: 0.4 }} {...tooltipStyle} />
          <Bar dataKey="gbv_minor" fill="var(--series-1)" radius={[4, 4, 0, 0]} maxBarSize={24} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function Row({ k, v }: { k: string; v: ReactNode }) {
  return (
    <li className="flex justify-between gap-2">
      <span className="text-zinc-500">{k}</span>
      <span className="font-medium tabular-nums">{v}</span>
    </li>
  );
}

function Ranked({ rows }: { rows: { id: string; name: string; bookings: number; gbv: string }[] }) {
  if (!rows.length) return <Empty text="No bookings in this period" />;
  return (
    <Table head={["Name", "Bookings", "GBV"]}>
      {rows.map((r) => (
        <tr key={r.id}>
          <Td>{r.name}</Td>
          <Td className="tabular-nums">{r.bookings}</Td>
          <Td className="tabular-nums">{r.gbv}</Td>
        </tr>
      ))}
    </Table>
  );
}
