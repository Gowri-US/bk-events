"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { RequirePerm } from "@/components/require-perm";
import { Button, Card, Empty, ErrorBox, Input, Label, Loading, PageHeader, Table, Td } from "@/components/ui";
import { download, errorMessage, get } from "@/lib/api";
import { rupees } from "@/lib/format";

type TaxReport = {
  month: string;
  totals_minor: { taxable: number; commission: number; commission_gst: number; tcs: number; tds: number };
  vendors: {
    vendor_id: string;
    name: string;
    gstin: string | null;
    pan_last4: string | null;
    bookings: number;
    taxable_minor: number;
    gross_minor: number;
    commission_minor: number;
    commission_gst_minor: number;
    tcs_minor: number;
    tds_minor: number;
  }[];
};

const ist = (offsetDays = 0) => new Date(Date.now() + 5.5 * 3_600_000 + offsetDays * 86_400_000).toISOString().slice(0, 10);

export default function ReportsPage() {
  return (
    <RequirePerm perm="report:read">
      <PageHeader title="Reports" sub="Figures come from bookings settled in the period (commission snapshots), in Indian time." />
      <div className="space-y-4">
        <BookingsExport />
        <TaxSummary />
      </div>
    </RequirePerm>
  );
}

function BookingsExport() {
  const [from, setFrom] = useState(() => ist(-29));
  const [to, setTo] = useState(() => ist());
  const m = useMutation({ mutationFn: () => download("/admin/reports/bookings.csv", { from, to }, `bk-bookings-${from}.csv`) });
  return (
    <Card title="Bookings export">
      <div className="flex flex-wrap items-end gap-3 text-sm">
        <Label text="From"><Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Label>
        <Label text="To"><Input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></Label>
        <Button className="mb-0.5" disabled={!from || !to || m.isPending} onClick={() => m.mutate()}>
          <Download className="size-4" aria-hidden /> {m.isPending ? "Preparing…" : "Download CSV"}
        </Button>
      </div>
      <p className="mt-2 text-xs text-zinc-500">Bookings created in the range, up to 10,000 rows. For longer periods, export month by month.</p>
      <div className="mt-2"><ErrorBox error={m.error ? errorMessage(m.error) : null} /></div>
    </Card>
  );
}

function TaxSummary() {
  const [month, setMonth] = useState(() => {
    const [y, m] = ist().slice(0, 7).split("-").map(Number); // previous IST month by default
    return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
  });
  const { data, error, isLoading } = useQuery({ queryKey: ["tax-report", month], queryFn: () => get<TaxReport>("/admin/reports/tax", { month }), enabled: /^\d{4}-\d{2}$/.test(month) });
  const csv = useMutation({ mutationFn: () => download("/admin/reports/tax", { month, format: "csv" }, `bk-tax-${month}.csv`) });
  const t = data?.totals_minor;

  return (
    <Card
      title="Monthly tax summary (per vendor)"
      actions={
        <div className="flex items-end gap-2">
          <Input type="month" aria-label="Month" value={month} onChange={(e) => setMonth(e.target.value)} className="w-40 py-1" />
          <Button variant="secondary" className="py-1" disabled={csv.isPending || !data} onClick={() => csv.mutate()}>
            <Download className="size-4" aria-hidden /> CSV
          </Button>
        </div>
      }
    >
      <p className="mb-3 text-xs text-zinc-500">For GST returns (GSTR-8 TCS) and TDS filings. Review with your CA before filing.</p>
      <ErrorBox error={error ?? (csv.error ? errorMessage(csv.error) : null)} />
      {isLoading ? (
        <Loading />
      ) : !data?.vendors.length ? (
        <Empty text="No settled bookings in this month" />
      ) : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
            {[
              ["Vendor taxable value", t!.taxable],
              ["Commission", t!.commission],
              ["GST on commission", t!.commission_gst],
              ["TCS collected (1%)", t!.tcs],
              ["TDS deducted (0.1%)", t!.tds],
            ].map(([label, v]) => (
              <div key={label as string} className="rounded-md border border-zinc-200 p-3 dark:border-zinc-800">
                <div className="text-xs text-zinc-500">{label}</div>
                <div className="mt-1 font-semibold tabular-nums">{rupees(v as number)}</div>
              </div>
            ))}
          </div>
          <Table head={["Vendor", "GSTIN", "Bookings", "Gross", "Taxable", "Commission", "GST on comm.", "TCS", "TDS"]}>
            {data.vendors.map((v) => (
              <tr key={v.vendor_id}>
                <Td><Link href={`/vendors/${v.vendor_id}`} className="hover:underline">{v.name}</Link></Td>
                <Td className="font-mono text-xs">{v.gstin ?? <span className="text-zinc-500">unregistered{v.pan_last4 ? ` · PAN …${v.pan_last4}` : ""}</span>}</Td>
                <Td className="tabular-nums">{v.bookings}</Td>
                <Td className="tabular-nums">{rupees(v.gross_minor)}</Td>
                <Td className="tabular-nums">{rupees(v.taxable_minor)}</Td>
                <Td className="tabular-nums">{rupees(v.commission_minor)}</Td>
                <Td className="tabular-nums">{rupees(v.commission_gst_minor)}</Td>
                <Td className="tabular-nums">{rupees(v.tcs_minor)}</Td>
                <Td className="tabular-nums">{rupees(v.tds_minor)}</Td>
              </tr>
            ))}
          </Table>
        </>
      )}
    </Card>
  );
}
