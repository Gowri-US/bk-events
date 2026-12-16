"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { RequirePerm } from "@/components/require-perm";
import { Button, Card, Dialog, Dl, ErrorBox, Input, Label, Loading, PageHeader, StatusBadge, Table, Td, Textarea } from "@/components/ui";
import { errorMessage, get, post, type Money } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { dateTime, humanize, cap } from "@/lib/format";

type Booking = {
  id: string;
  code: string;
  status: string;
  payment_status: string;
  starts_at: string;
  ends_at: string;
  timezone: string;
  guests: number | null;
  customer_notes: string | null;
  service_address: Record<string, string> | null;
  service: { id: string; title: string; category: string; booking_model: string };
  package: { id: string; name: string } | null;
  event: { id: string; name: string } | null;
  vendor: { id: string; name: string; phone?: string; email?: string };
  customer: { id: string; name: string | null; phone?: string; email?: string };
  lines: { type: string; name: string; qty: number; unit_price: Money; amount: Money; tax_rate_bps: number; tax: Money }[];
  totals: Record<"subtotal" | "tax" | "fee" | "discount" | "total" | "paid" | "refunded" | "due", Money>;
  hold: { kind: string; expires_at: string } | null;
  respond_by: string | null;
  payments: { id: string; kind: string; method: string | null; amount: Money; status: string; captured_at: string | null }[];
  history: { from: string | null; to: string; event: string; actor: string; reason: string | null; at: string }[];
  created_at: string;
};

/** Statuses the engine lets an admin cancel from (booking-state.ts ADMIN_CANCEL). */
const CANCELLABLE = new Set(["PENDING_VENDOR_APPROVAL", "AWAITING_PAYMENT", "CONFIRMED", "IN_PROGRESS", "DISPUTED"]);

export default function BookingPage() {
  return (
    <RequirePerm perm="booking:read">
      <BookingDetail />
    </RequirePerm>
  );
}

function BookingDetail() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const [cancelling, setCancelling] = useState(false);
  const { data: b, error, isLoading } = useQuery({ queryKey: ["booking", id], queryFn: () => get<Booking>(`/admin/bookings/${id}`) });

  if (isLoading) return <Loading />;
  if (!b) return <ErrorBox error={error ?? "Booking not found"} />;
  const t = b.totals;

  return (
    <>
      <Link href="/bookings" className="text-sm text-zinc-500 hover:underline">← Bookings</Link>
      <PageHeader
        title={b.code}
        sub={<span className="inline-flex items-center gap-2"><StatusBadge status={b.status} /> <StatusBadge status={b.payment_status} /> created {dateTime(b.created_at)}</span>}
        actions={can("booking:cancel") && CANCELLABLE.has(b.status) && <Button variant="danger" onClick={() => setCancelling(true)}>Cancel booking</Button>}
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Booking">
          <Dl
            items={[
              ["Service", <>{b.service.title}<div className="text-xs text-zinc-500">{cap(b.service.category)} · {humanize(b.service.booking_model)}</div></>],
              ["Package", b.package?.name],
              ["When", `${dateTime(b.starts_at)} → ${dateTime(b.ends_at)}`],
              ["Guests", b.guests],
              ["Event", b.event?.name],
              ["Address", b.service_address ? Object.values(b.service_address).filter(Boolean).join(", ") : null],
              ["Customer notes", b.customer_notes],
              ["Hold", b.hold ? `${humanize(b.hold.kind)} until ${dateTime(b.hold.expires_at)}` : null],
              ["Vendor must respond by", b.respond_by ? dateTime(b.respond_by) : null],
            ]}
          />
        </Card>
        <Card title="People">
          <Dl
            items={[
              ["Customer", <><Link href={`/customers/${b.customer.id}`} className="text-indigo-700 hover:underline dark:text-indigo-400">{b.customer.name ?? "—"}</Link><div className="text-xs text-zinc-500">{[b.customer.phone, b.customer.email].filter(Boolean).join(" · ")}</div></>],
              ["Vendor", <><Link href={`/vendors/${b.vendor.id}`} className="text-indigo-700 hover:underline dark:text-indigo-400">{b.vendor.name}</Link><div className="text-xs text-zinc-500">{[b.vendor.phone, b.vendor.email].filter(Boolean).join(" · ")}</div></>],
            ]}
          />
        </Card>
      </div>

      <Card title="Price" className="mt-4">
        <Table head={["Item", "Qty", "Unit", "Amount", "Tax"]}>
          {b.lines.map((l, i) => (
            <tr key={i}>
              <Td>{l.name}<div className="text-xs text-zinc-500">{humanize(l.type)}</div></Td>
              <Td className="tabular-nums">{l.qty}</Td>
              <Td className="tabular-nums">{l.unit_price.formatted}</Td>
              <Td className="tabular-nums">{l.amount.formatted}</Td>
              <Td className="tabular-nums">{l.tax.formatted} <span className="text-xs text-zinc-500">({l.tax_rate_bps / 100}%)</span></Td>
            </tr>
          ))}
        </Table>
        <div className="mt-3 ml-auto max-w-xs">
          <Dl
            items={[
              ["Subtotal", t.subtotal.formatted],
              ["Tax", t.tax.formatted],
              ["Platform fee", t.fee.formatted],
              ["Discount", t.discount.amount_minor ? `− ${t.discount.formatted}` : t.discount.formatted],
              ["Total", <b key="t">{t.total.formatted}</b>],
              ["Paid", t.paid.formatted],
              ["Refunded", t.refunded.formatted],
              ["Due", t.due.formatted],
            ]}
          />
        </div>
      </Card>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title="Payments">
          {b.payments.length ? (
            <Table head={["Kind", "Method", "Amount", "Status", "Captured"]}>
              {b.payments.map((p) => (
                <tr key={p.id}>
                  <Td>{humanize(p.kind)}</Td>
                  <Td>{p.method ?? "—"}</Td>
                  <Td className="tabular-nums">{p.amount.formatted}</Td>
                  <Td><StatusBadge status={p.status} /></Td>
                  <Td className="whitespace-nowrap">{dateTime(p.captured_at)}</Td>
                </tr>
              ))}
            </Table>
          ) : (
            <p className="text-sm text-zinc-500">No payments yet.</p>
          )}
        </Card>
        <Card title="History">
          <ol className="space-y-2 text-sm">
            {b.history.map((h, i) => (
              <li key={i} className="border-l-2 border-zinc-200 pl-3 dark:border-zinc-700">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={h.to} />
                  <span className="text-xs text-zinc-500">{humanize(h.event)} by {humanize(h.actor)} · {dateTime(h.at)}</span>
                </div>
                {h.reason && <p className="mt-0.5 text-zinc-600 dark:text-zinc-400">{h.reason}</p>}
              </li>
            ))}
          </ol>
        </Card>
      </div>

      {cancelling && <CancelDialog booking={b} onClose={() => setCancelling(false)} />}
    </>
  );
}

function CancelDialog({ booking, onClose }: { booking: Booking; onClose: () => void }) {
  const qc = useQueryClient();
  const refundable = booking.totals.paid.amount_minor - booking.totals.refunded.amount_minor;
  const [reason, setReason] = useState("");
  const [custom, setCustom] = useState(false);
  const [refund, setRefund] = useState((refundable / 100).toFixed(2));
  // One key per dialog: a retried submit after a network error can't cancel/refund twice.
  const [key] = useState(() => crypto.randomUUID());

  const refundMinor = Math.round(Number(refund) * 100);
  const refundValid = !custom || (Number.isFinite(refundMinor) && refundMinor >= 0 && refundMinor <= refundable);

  const m = useMutation({
    mutationFn: () => post(`/admin/bookings/${booking.id}/cancel`, { reason: reason.trim(), ...(custom && { refund_minor: refundMinor }) }, key),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["booking", booking.id] });
      qc.invalidateQueries({ queryKey: ["bookings"] });
      onClose();
    },
  });

  return (
    <Dialog open title={`Cancel ${booking.code}`} onClose={onClose}>
      <div className="space-y-4 text-sm">
        <p className="text-zinc-600 dark:text-zinc-400">
          The slot is released and both sides are notified. By default the customer is refunded everything paid ({booking.totals.paid.formatted}
          {booking.totals.refunded.amount_minor ? `, less ${booking.totals.refunded.formatted} already refunded` : ""}).
        </p>
        <Label text="Reason (required, kept in the audit trail)">
          <Textarea rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Label>
        {refundable > 0 && (
          <div className="space-y-2">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={custom} onChange={(e) => setCustom(e.target.checked)} /> Refund a different amount
            </label>
            {custom && (
              <Label text="Refund (₹)">
                <Input type="number" min={0} step="0.01" max={refundable / 100} value={refund} onChange={(e) => setRefund(e.target.value)} />
                {!refundValid && <span className="text-xs text-red-600">Between ₹0 and ₹{(refundable / 100).toFixed(2)}</span>}
              </Label>
            )}
          </div>
        )}
        <ErrorBox error={m.error ? errorMessage(m.error) : null} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Keep booking</Button>
          <Button variant="danger" disabled={m.isPending || !reason.trim() || !refundValid} onClick={() => m.mutate()}>
            {m.isPending ? "Cancelling…" : "Cancel booking"}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
