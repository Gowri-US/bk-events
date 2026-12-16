"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { Button, Card, Empty, ErrorBox, Loading, Pager, Select, StatusBadge, Table, Td } from "@/components/ui";
import { get, type Money, type Page } from "@/lib/api";
import { useAcceptedVendors, vendorOptions } from "@/lib/billing";
import { date } from "@/lib/format";
import { MarkPaidDialog } from "./mark-paid";

type Row = {
  booking_id: string;
  code: string;
  vendor: { id: string; name: string };
  settled_at: string;
  booking_total: Money;
  rate_bps: number;
  commission: Money;
  deductions: Money;
  due: Money;
  state: "DUE" | "PAID" | "DEDUCTED" | "REVERSED";
  paid_at: string | null;
  reference: string | null;
};

const STATES = [
  { value: "", label: "All" },
  { value: "DUE", label: "Due from vendor" },
  { value: "PAID", label: "Paid by vendor" },
  { value: "DEDUCTED", label: "Taken from online payment" },
  { value: "REVERSED", label: "Given back" },
];
const label = (s: string) => STATES.find((x) => x.value === s)?.label ?? s;

/** Commission per completed booking: taken from online payments, or owed by the vendor when the customer paid them directly. */
export function CommissionLog({ vendor, onVendor }: { vendor: string; onVendor: (id: string) => void }) {
  const [state, setState] = useState("");
  const [page, setPage] = useState(1);
  const [paying, setPaying] = useState<Row | null>(null);
  const vendors = useAcceptedVendors();
  const { data, error, isLoading } = useQuery({
    queryKey: ["billing", "commissions", vendor, state, page],
    queryFn: () => get<Page<Row> & { totals: { commission: Money; due: Money } }>("/admin/billing/commissions", { vendor_id: vendor, state, page, page_size: 20 }),
    placeholderData: keepPreviousData,
  });
  return (
    <Card title="Commission log">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Select aria-label="Vendor" className="w-64" options={vendorOptions(vendors.data, "All vendors")} value={vendor} onChange={(e) => (onVendor(e.target.value), setPage(1))} />
        <Select aria-label="State" className="w-56" options={STATES} value={state} onChange={(e) => (setState(e.target.value), setPage(1))} />
        {data && (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Commission earned <b className="tabular-nums text-zinc-900 dark:text-zinc-100">{data.totals.commission.formatted}</b>, still due from vendors{" "}
            <b className="tabular-nums text-zinc-900 dark:text-zinc-100">{data.totals.due.formatted}</b>
          </p>
        )}
      </div>
      <ErrorBox error={error} />
      {isLoading ? (
        <Loading />
      ) : !data?.data.length ? (
        <Empty text="Nothing here yet. A booking appears once it is completed." />
      ) : (
        <>
          <Table head={["Booking", "Vendor", "Booking value", "Commission", "Due incl. taxes", "State", ""]}>
            {data.data.map((r) => (
              <tr key={r.booking_id}>
                <Td><Link href={`/bookings/${r.booking_id}`} className="font-medium text-indigo-700 hover:underline dark:text-indigo-400">{r.code}</Link><div className="text-xs text-zinc-500">{date(r.settled_at)}</div></Td>
                <Td><Link href={`/vendors/${r.vendor.id}`} className="hover:underline">{r.vendor.name}</Link></Td>
                <Td className="tabular-nums">{r.booking_total.formatted}</Td>
                <Td className="tabular-nums">{r.commission.formatted}<div className="text-xs text-zinc-500">{r.rate_bps / 100}%</div></Td>
                <Td className="tabular-nums">{r.due.amount_minor ? r.due.formatted : "—"}</Td>
                <Td><StatusBadge status={r.state} label={label(r.state)} />{r.paid_at && <div className="mt-1 text-xs text-zinc-500">{date(r.paid_at)}{r.reference && `, ${r.reference}`}</div>}</Td>
                <Td>{r.state === "DUE" && <Button variant="success" className="px-2.5 py-1.5 text-xs whitespace-nowrap" onClick={() => setPaying(r)}>Set as paid</Button>}</Td>
              </tr>
            ))}
          </Table>
          <Pager page={data.page.page} pageSize={data.page.page_size} total={data.page.total} onPage={setPage} />
        </>
      )}
      {paying && (
        <MarkPaidDialog
          title={`Commission paid: ${paying.vendor.name}`}
          text={`${paying.due.formatted} for booking ${paying.code}. This covers the commission, the GST on it and the tax you must pass on.`}
          path={`/admin/billing/commissions/${paying.booking_id}/mark-paid`}
          onClose={() => setPaying(null)}
        />
      )}
    </Card>
  );
}
