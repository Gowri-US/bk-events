"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Plus, XCircle } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { CreateBookingDialog } from "@/components/create-booking";
import { RequirePerm } from "@/components/require-perm";
import { Button, Card, cx, Dialog, Empty, ErrorBox, Input, Label, Loading, PageHeader, Pager, Select, StatusBadge, Table, Td, Textarea } from "@/components/ui";
import { api, errorMessage, get, type Money, type Page } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date, dateTime } from "@/lib/format";

type BookingRow = {
  id: string;
  code: string;
  status: string;
  payment_status: string;
  starts_at: string;
  service: string;
  vendor: string;
  customer: { name: string | null; phone: string | null };
  total: Money;
  paid: Money;
  balance: Money;
  source: string;
  created_at: string;
};

const BOOKING_STATUSES = ["", "PENDING_VENDOR_APPROVAL", "AWAITING_PAYMENT", "CONFIRMED", "IN_PROGRESS", "COMPLETED", "CANCELLED", "DISPUTED", "REJECTED", "EXPIRED", "DRAFT"];

/** Short booking-status labels so the table fits. */
const STATUS_LABEL: Record<string, string> = { PENDING_VENDOR_APPROVAL: "Awaiting vendor", AWAITING_PAYMENT: "Awaiting payment" };

/** Payment status in plain words (separate column from the booking status). */
const PAYMENT_LABEL: Record<string, string> = {
  UNPAID: "Unpaid",
  PARTIALLY_PAID: "Partly paid",
  PAID: "Fully paid",
  REFUND_PENDING: "Refund pending",
  PARTIALLY_REFUNDED: "Partly refunded",
  REFUNDED: "Refunded",
};
const PAYMENT_TONE: Record<string, string> = {
  UNPAID: "bg-zinc-100 text-zinc-700 ring-zinc-500/20 dark:bg-zinc-800 dark:text-zinc-300",
  PARTIALLY_PAID: "bg-amber-50 text-amber-800 ring-amber-600/20 dark:bg-amber-950 dark:text-amber-300",
  PAID: "bg-emerald-50 text-emerald-700 ring-emerald-600/20 dark:bg-emerald-950 dark:text-emerald-300",
  REFUND_PENDING: "bg-sky-50 text-sky-700 ring-sky-600/20 dark:bg-sky-950 dark:text-sky-300",
  PARTIALLY_REFUNDED: "bg-sky-50 text-sky-700 ring-sky-600/20 dark:bg-sky-950 dark:text-sky-300",
  REFUNDED: "bg-sky-50 text-sky-700 ring-sky-600/20 dark:bg-sky-950 dark:text-sky-300",
};

function PaymentBadge({ status }: { status: string }) {
  return <span className={cx("inline-flex rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset", PAYMENT_TONE[status] ?? PAYMENT_TONE.UNPAID)}>{PAYMENT_LABEL[status] ?? status}</span>;
}

export default function BookingsPage() {
  return (
    <RequirePerm perm="booking:read">
      <BookingList />
    </RequirePerm>
  );
}

function BookingList() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [f, setF] = useState({ status: "", code: "", from: "", to: "" });
  const [page, setPage] = useState(1);
  const [deciding, setDeciding] = useState<{ row: BookingRow; accept: boolean } | null>(null);
  const [creating, setCreating] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => (setF((s) => ({ ...s, [k]: e.target.value })), setPage(1));
  const { data, error, isLoading } = useQuery({
    queryKey: ["bookings", f, page],
    queryFn: () => get<Page<BookingRow>>("/admin/bookings", { ...f, code: f.code.trim(), page, page_size: 20 }),
    placeholderData: keepPreviousData,
  });
  const canDecide = can("booking:write");
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["bookings"] });
    qc.invalidateQueries({ queryKey: ["dashboard"] });
  };

  return (
    <>
      <PageHeader
        title="Bookings"
        sub="Dates filter on the booked service date. Accept ✓ or reject ✗ requests waiting for the vendor."
        actions={
          can("booking:create") && (
            <Button onClick={() => setCreating(true)}>
              <Plus className="size-4" aria-hidden /> Create booking
            </Button>
          )
        }
      />
      <Card>
        <div className="mb-4 grid gap-2 sm:grid-cols-4">
          <Label text="Booking status"><Select options={BOOKING_STATUSES} value={f.status} onChange={set("status")} /></Label>
          <Label text="Booking code"><Input placeholder="BKE-2026-000123" value={f.code} onChange={set("code")} /></Label>
          <Label text="From"><Input type="date" value={f.from} onChange={set("from")} /></Label>
          <Label text="To"><Input type="date" value={f.to} onChange={set("to")} /></Label>
        </div>
        <ErrorBox error={error} />
        {isLoading ? (
          <Loading />
        ) : !data?.data.length ? (
          <Empty text="No bookings match" />
        ) : (
          <>
            <Table head={["Code", "Date", "Service / vendor", "Customer", "Total / paid", "Balance", "Payment", "Booking status", ...(canDecide ? ["Actions"] : [])]}>
              {data.data.map((b) => (
                <tr key={b.id} className="hover:bg-zinc-50 dark:hover:bg-zinc-800/50">
                  <Td className="whitespace-nowrap">
                    <Link href={`/bookings/${b.id}`} className="font-mono text-xs font-medium text-indigo-700 hover:underline dark:text-indigo-400">{b.code}</Link>
                    {b.source === "ADMIN" && <div className="text-[11px] text-zinc-500">by admin</div>}
                  </Td>
                  <Td className="whitespace-nowrap">
                    {date(b.starts_at)}
                    <div className="text-xs text-zinc-500">{new Date(b.starts_at).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" })}</div>
                  </Td>
                  <Td className="max-w-[11rem]"><div className="truncate" title={b.service}>{b.service}</div><div className="truncate text-xs text-zinc-500" title={b.vendor}>{b.vendor}</div></Td>
                  <Td className="whitespace-nowrap">{b.customer.name ?? "—"}<div className="text-xs text-zinc-500">{b.customer.phone}</div></Td>
                  <Td className="tabular-nums whitespace-nowrap">
                    {b.total.formatted}
                    <div className="text-xs text-zinc-500">paid {b.paid.formatted}</div>
                  </Td>
                  <Td className={cx("tabular-nums whitespace-nowrap font-medium", b.balance.amount_minor > 0 ? "text-amber-700 dark:text-amber-400" : "text-zinc-400")}>{b.balance.formatted}</Td>
                  <Td><PaymentBadge status={b.payment_status} /></Td>
                  <Td><StatusBadge status={b.status} label={STATUS_LABEL[b.status]} /></Td>
                  {canDecide && (
                    <Td className="whitespace-nowrap">
                      {b.status === "PENDING_VENDOR_APPROVAL" ? (
                        <div className="flex items-center gap-1">
                          <button className="grid size-7 place-items-center rounded-full text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950" title="Accept" aria-label={`Accept ${b.code}`} onClick={() => setDeciding({ row: b, accept: true })}>
                            <CheckCircle2 className="size-5" aria-hidden />
                          </button>
                          <button className="grid size-7 place-items-center rounded-full text-red-600 hover:bg-red-50 dark:hover:bg-red-950" title="Reject" aria-label={`Reject ${b.code}`} onClick={() => setDeciding({ row: b, accept: false })}>
                            <XCircle className="size-5" aria-hidden />
                          </button>
                        </div>
                      ) : (
                        <span className="text-xs text-zinc-400">—</span>
                      )}
                    </Td>
                  )}
                </tr>
              ))}
            </Table>
            <Pager page={data.page.page} pageSize={data.page.page_size} total={data.page.total} onPage={setPage} />
          </>
        )}
      </Card>
      {deciding && <DecisionDialog row={deciding.row} accept={deciding.accept} onClose={() => setDeciding(null)} onDone={() => (setDeciding(null), refresh())} />}
      {creating && <CreateBookingDialog onClose={() => setCreating(false)} onCreated={refresh} />}
    </>
  );
}

const REJECT_REASONS = [
  { value: "NOT_AVAILABLE", label: "Not available on this date" },
  { value: "PRICE_CHANGED", label: "Price changed" },
  { value: "OUTSIDE_SERVICE_AREA", label: "Outside service area" },
  { value: "REQUIREMENTS_NOT_MET", label: "Requirements can't be met" },
  { value: "OTHER", label: "Other reason" },
];

/** Admin decides on the vendor's behalf. Accept → awaiting payment (date held for the payment window). */
function DecisionDialog({ row, accept, onClose, onDone }: { row: BookingRow; accept: boolean; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState("NOT_AVAILABLE");
  const [note, setNote] = useState("");
  const [key] = useState(() => crypto.randomUUID());
  const m = useMutation({
    mutationFn: () =>
      api("POST", `/admin/bookings/${row.id}/${accept ? "accept" : "reject"}`, {
        body: accept ? { ...(note.trim() && { note: note.trim() }) } : { reason_code: reason, ...(note.trim() && { note: note.trim() }) },
        idempotencyKey: key,
      }),
    onSuccess: onDone,
  });
  return (
    <Dialog open title={`${accept ? "Accept" : "Reject"} booking ${row.code}?`} onClose={onClose}>
      <div className="space-y-4 text-sm">
        <p className="text-zinc-600 dark:text-zinc-300">
          {row.service} for {row.customer.name ?? "the customer"} on {dateTime(row.starts_at)} — {row.total.formatted}.
        </p>
        <p className="rounded-lg bg-zinc-50 px-3 py-2 text-xs text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
          {accept
            ? "The booking moves to Awaiting payment and the date is held while the customer pays. When the customer pays the full amount, Payment shows Fully paid; the booking becomes Completed after the event."
            : "The customer is told the vendor can't take this booking. Nothing was paid, so nothing is refunded."}
        </p>
        {!accept && (
          <Label text="Reason">
            <Select value={reason} onChange={(e) => setReason(e.target.value)} options={REJECT_REASONS} />
          </Label>
        )}
        <Label text={accept ? "Note to customer (optional)" : reason === "OTHER" ? "Explain the reason (required)" : "Details (optional)"}>
          <Textarea rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
        </Label>
        <ErrorBox error={m.error ? errorMessage(m.error) : null} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant={accept ? "success" : "danger"} disabled={m.isPending || (!accept && reason === "OTHER" && note.trim().length < 3)} onClick={() => m.mutate()}>
            {m.isPending ? "Saving…" : accept ? "Accept booking" : "Reject booking"}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
