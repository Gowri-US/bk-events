"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { RequirePerm } from "@/components/require-perm";
import { Card, Empty, ErrorBox, Input, Label, Loading, PageHeader, Pager, Select, StatusBadge, Table, Td } from "@/components/ui";
import { get, type Money, type Page } from "@/lib/api";
import { useAcceptedVendors, vendorOptions } from "@/lib/billing";
import { dateTime, humanize } from "@/lib/format";

type Payment = {
  id: string;
  type: "BOOKING" | "SUBSCRIPTION" | "COMMISSION";
  kind: string;
  paid_at: string;
  amount: Money;
  method: "ONLINE" | "OFFLINE";
  channel: string | null;
  reference: string | null;
  payer: string | null;
  vendor: { id: string; name: string };
  booking: { id: string; code: string } | null;
  title: string | null;
};

const TYPES = [
  { value: "", label: "All payments" },
  { value: "BOOKING", label: "Bookings" },
  { value: "SUBSCRIPTION", label: "Vendor subscriptions" },
  { value: "COMMISSION", label: "Commission from vendors" },
];
const METHODS = [
  { value: "", label: "Online and offline" },
  { value: "ONLINE", label: "Online" },
  { value: "OFFLINE", label: "Cash / offline" },
];

export default function PaymentsPage() {
  return (
    <RequirePerm perm="payment:read">
      <Payments />
    </RequirePerm>
  );
}

function Payments() {
  const [f, setF] = useState({ type: "", method: "", vendor_id: "", from: "", to: "" });
  const [page, setPage] = useState(1);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => (setF({ ...f, [k]: e.target.value }), setPage(1));
  const vendors = useAcceptedVendors();
  const { data, error, isLoading } = useQuery({
    queryKey: ["payments", f, page],
    queryFn: () => get<Page<Payment> & { totals: { total: Money; online: Money; offline: Money } }>("/admin/payments", { ...f, page, page_size: 20 }),
    placeholderData: keepPreviousData,
  });

  return (
    <>
      <PageHeader title="Completed payments" sub="All money received: customers paying for bookings, and vendors paying subscriptions or commission." />
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        {([["Total received", data?.totals.total], ["Online", data?.totals.online], ["Cash / offline", data?.totals.offline]] as const).map(([label, m]) => (
          <Card key={label}>
            <div className="text-sm text-zinc-500">{label}</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">{m?.formatted ?? "—"}</div>
          </Card>
        ))}
      </div>
      <Card>
        <div className="mb-3 flex flex-wrap items-end gap-2">
          <Select aria-label="Type" className="w-56" options={TYPES} value={f.type} onChange={set("type")} />
          <Select aria-label="Method" className="w-48" options={METHODS} value={f.method} onChange={set("method")} />
          <Select aria-label="Vendor" className="w-56" options={vendorOptions(vendors.data, "All vendors")} value={f.vendor_id} onChange={set("vendor_id")} />
          <Label text="From"><Input type="date" className="w-40" value={f.from} onChange={set("from")} /></Label>
          <Label text="To"><Input type="date" className="w-40" value={f.to} onChange={set("to")} /></Label>
        </div>
        <ErrorBox error={error} />
        {isLoading ? (
          <Loading />
        ) : !data?.data.length ? (
          <Empty text="No completed payments match" />
        ) : (
          <>
            <Table head={["Received", "For", "Paid by", "Vendor", "Amount", "Method"]}>
              {data.data.map((p) => (
                <tr key={`${p.type}:${p.id}`}>
                  <Td className="whitespace-nowrap">{dateTime(p.paid_at)}</Td>
                  <Td>
                    {p.booking ? <Link href={`/bookings/${p.booking.id}`} className="font-medium text-indigo-700 hover:underline dark:text-indigo-400">{p.booking.code}</Link> : <span className="font-medium">{p.title} plan</span>}
                    <div className="text-xs text-zinc-500">{p.type === "BOOKING" ? `${humanize(p.kind)} payment, ${p.title}` : p.type === "COMMISSION" ? "Commission" : "Subscription"}</div>
                  </Td>
                  <Td>{p.payer ?? "—"}</Td>
                  <Td><Link href={`/vendors/${p.vendor.id}`} className="hover:underline">{p.vendor.name}</Link></Td>
                  <Td className="font-medium tabular-nums">{p.amount.formatted}</Td>
                  <Td>
                    <StatusBadge status={p.method === "ONLINE" ? "PAID" : "CLOSED"} label={p.method === "ONLINE" ? "Online" : "Offline"} />
                    <div className="mt-1 text-xs break-all text-zinc-500">{[p.channel && p.channel !== p.method && humanize(p.channel.toUpperCase()), p.reference].filter(Boolean).join(", ")}</div>
                  </Td>
                </tr>
              ))}
            </Table>
            <Pager page={data.page.page} pageSize={data.page.page_size} total={data.page.total} onPage={setPage} />
          </>
        )}
      </Card>
    </>
  );
}
