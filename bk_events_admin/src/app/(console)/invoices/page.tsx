"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { RequirePerm } from "@/components/require-perm";
import { Button, Card, Empty, ErrorBox, Input, Loading, PageHeader, Pager, Select, Table, Td } from "@/components/ui";
import { errorMessage, get, post, type Money, type Page } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date } from "@/lib/format";

type Invoice = {
  id: string;
  number: string;
  kind: string;
  title: string;
  issuer: string;
  issued_at: string;
  seller: string | null;
  buyer: string | null;
  booking_id: string | null;
  booking_code: string | null;
  vendor_id: string | null;
  month: string | null;
  taxable: Money;
  tax: Money;
  total: Money;
  original_id: string | null;
};

const KINDS = [
  { value: "", label: "All types" },
  { value: "SERVICE_ON_BEHALF", label: "Service (on vendor's behalf)" },
  { value: "PLATFORM_FEE", label: "Platform fee" },
  { value: "COMMISSION_TO_VENDOR", label: "Commission to vendor" },
  { value: "CREDIT_NOTE", label: "Credit note" },
];
const kindLabel = (k: string) => KINDS.find((x) => x.value === k)?.label ?? k;

const prevIstMonth = () => {
  const [y, m] = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 7).split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
};

export default function InvoicesPage() {
  return (
    <RequirePerm perm="payment:read">
      <Invoices />
    </RequirePerm>
  );
}

function Invoices() {
  const { can } = useAuth();
  const [f, setF] = useState({ kind: "", month: "", number: "" });
  const [page, setPage] = useState(1);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => (setF((s) => ({ ...s, [k]: e.target.value })), setPage(1));
  const { data, error, isLoading } = useQuery({
    queryKey: ["invoices", f, page],
    queryFn: () => get<Page<Invoice>>("/admin/invoices", { ...f, number: f.number.trim(), page, page_size: 50 }),
    placeholderData: keepPreviousData,
  });

  return (
    <>
      <PageHeader title="Invoices" sub="GST documents issued by the platform and on vendors' behalf. Numbers are gapless per issuer and financial year." />
      {can("commission:write") && <CommissionRun />}
      <Card>
        <div className="mb-3 flex flex-wrap gap-2">
          <Select aria-label="Type" className="w-56" options={KINDS} value={f.kind} onChange={set("kind")} />
          <Input aria-label="Month issued" type="month" className="w-40" value={f.month} onChange={set("month")} />
          <Input aria-label="Number" className="w-48 font-mono" placeholder="Invoice no." value={f.number} onChange={set("number")} />
        </div>
        <ErrorBox error={error} />
        {isLoading ? (
          <Loading />
        ) : !data?.data.length ? (
          <Empty text="No invoices match" />
        ) : (
          <>
            <Table head={["Number", "Type", "Issued", "Seller → buyer", "Booking / month", "Taxable", "GST", "Total", ""]}>
              {data.data.map((i) => (
                <tr key={i.id}>
                  <Td className="font-mono text-xs whitespace-nowrap">{i.number}</Td>
                  <Td>{kindLabel(i.kind)}<div className="text-xs text-zinc-500">{i.title}</div></Td>
                  <Td className="whitespace-nowrap">{date(i.issued_at)}</Td>
                  <Td className="text-xs">
                    {i.vendor_id && i.issuer !== "PLATFORM" ? <Link href={`/vendors/${i.vendor_id}`} className="hover:underline">{i.seller}</Link> : i.seller}
                    <span className="text-zinc-400"> → </span>
                    {i.buyer}
                  </Td>
                  <Td className="text-xs">
                    {i.booking_id ? <Link href={`/bookings/${i.booking_id}`} className="font-mono text-indigo-700 hover:underline dark:text-indigo-400">{i.booking_code ?? "booking"}</Link> : i.month ?? "—"}
                  </Td>
                  <Td className="tabular-nums">{i.taxable.formatted}</Td>
                  <Td className="tabular-nums">{i.tax.formatted}</Td>
                  <Td className="font-medium tabular-nums">{i.kind === "CREDIT_NOTE" ? `− ${i.total.formatted}` : i.total.formatted}</Td>
                  <Td><PdfButton id={i.id} /></Td>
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

/** PDFs are rendered on first request and served via a 5-minute signed link. */
function PdfButton({ id }: { id: string }) {
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const open = async () => {
    setErr(null);
    setBusy(true);
    const tab = window.open("about:blank", "_blank"); // opened synchronously so pop-up blockers allow it
    try {
      const { url } = await get<{ url: string }>(`/admin/invoices/${id}/pdf`);
      if (tab) {
        tab.opener = null;
        tab.location.href = url;
      } else window.location.assign(url);
    } catch (e) {
      tab?.close();
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button variant="ghost" className="px-2 py-1 text-xs" disabled={busy} onClick={open} aria-label="Open PDF">
        <FileText className="size-4" aria-hidden /> PDF
      </Button>
      {err && <div className="text-xs text-red-600">{err}</div>}
    </>
  );
}

function CommissionRun() {
  const qc = useQueryClient();
  const [latest] = useState(prevIstMonth);
  const [month, setMonth] = useState(latest);
  const m = useMutation({
    mutationFn: () => post<{ month: string; vendors: number; issued: number }>("/admin/invoices/commission", { month }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["invoices"] }),
  });
  return (
    <Card className="mb-4" title="Monthly commission invoices">
      <div className="flex flex-wrap items-end gap-3 text-sm">
        <Input type="month" aria-label="Month" value={month} max={latest} onChange={(e) => setMonth(e.target.value)} className="w-40" />
        <Button disabled={!month || m.isPending} onClick={() => m.mutate()}>{m.isPending ? "Issuing…" : "Issue for month"}</Button>
        {m.data && <span className="text-zinc-600 dark:text-zinc-400">{m.data.issued} new invoice(s) for {m.data.vendors} vendor(s) in {m.data.month}.</span>}
      </div>
      <p className="mt-2 text-xs text-zinc-500">One invoice per vendor for commission + GST on bookings settled that month. Safe to run again: vendors already invoiced are skipped. Only after the month has ended.</p>
      <div className="mt-2"><ErrorBox error={m.error ? errorMessage(m.error) : null} /></div>
    </Card>
  );
}
