"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { RequirePerm } from "@/components/require-perm";
import { TicketThread } from "@/components/ticket-thread";
import { Button, Card, cx, Dl, ErrorBox, Input, Label, Loading, PageHeader, StatusBadge, Textarea } from "@/components/ui";
import { errorMessage, get, post, type Money } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { dateTime, humanize } from "@/lib/format";

type Dispute = {
  id: string;
  status: string;
  reason: string;
  raised_by: string;
  booking: { id: string; code: string; status: string; starts_at: string; vendor: { id: string; name: string }; customer: { id: string; name: string | null }; service_value: Money; total: Money; paid: Money };
  ticket: { id: string; code: string } | null;
  resolution: string | null;
  refund: Money | null;
  penalty: Money | null;
  resolved_at: string | null;
  opened_at: string;
};


type Resolution = "NO_ACTION" | "PARTIAL_REFUND" | "FULL_REFUND" | "VENDOR_PENALTY";

const OUTCOMES: { value: Resolution; label: string; help: string }[] = [
  { value: "NO_ACTION", label: "No action", help: "Booking completes as normal; the vendor is paid." },
  { value: "PARTIAL_REFUND", label: "Partial refund", help: "Refund part of the payment. Booking completes; vendor keeps the rest (commission still applies)." },
  { value: "FULL_REFUND", label: "Full refund", help: "Booking is cancelled and everything paid is refunded. Commission, GST, TCS and TDS are reversed." },
  { value: "VENDOR_PENALTY", label: "Vendor penalty", help: "Charge the vendor a penalty from their balance (up to the service value). No refund to the customer." },
];

export default function DisputePage() {
  return (
    <RequirePerm perm="dispute:resolve">
      <DisputeDetail />
    </RequirePerm>
  );
}

function DisputeDetail() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const qc = useQueryClient();
  const { data: d, error, isLoading } = useQuery({ queryKey: ["dispute", id], queryFn: () => get<Dispute>(`/admin/disputes/${id}`) });

  const review = useMutation({
    mutationFn: () => post(`/admin/disputes/${id}/review`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["dispute", id] });
      qc.invalidateQueries({ queryKey: ["disputes"] });
    },
  });

  if (isLoading) return <Loading />;
  if (!d) return <ErrorBox error={error ?? "Dispute not found"} />;
  const open = d.status === "OPEN" || d.status === "UNDER_REVIEW";

  return (
    <>
      <Link href="/disputes" className="text-sm text-zinc-500 hover:underline">← Disputes</Link>
      <PageHeader
        title={`Dispute on ${d.booking.code}`}
        sub={<span className="inline-flex items-center gap-2"><StatusBadge status={d.status} /> {humanize(d.reason)} · raised by {humanize(d.raised_by)} · {dateTime(d.opened_at)}</span>}
        actions={d.status === "OPEN" && <Button variant="secondary" disabled={review.isPending} onClick={() => review.mutate()}>Start review</Button>}
      />
      <ErrorBox error={review.error ? errorMessage(review.error) : null} />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Booking">
          <Dl
            items={[
              ["Booking", can("booking:read") ? <Link href={`/bookings/${d.booking.id}`} className="text-indigo-700 hover:underline dark:text-indigo-400">{d.booking.code}</Link> : d.booking.code],
              ["Status", <StatusBadge key="s" status={d.booking.status} />],
              ["Event date", dateTime(d.booking.starts_at)],
              ["Vendor", <Link key="v" href={`/vendors/${d.booking.vendor.id}`} className="text-indigo-700 hover:underline dark:text-indigo-400">{d.booking.vendor.name}</Link>],
              ["Customer", <Link key="c" href={`/customers/${d.booking.customer.id}`} className="text-indigo-700 hover:underline dark:text-indigo-400">{d.booking.customer.name ?? "—"}</Link>],
              ["Service value", d.booking.service_value.formatted],
              ["Total", d.booking.total.formatted],
              ["Paid (net of refunds)", d.booking.paid.formatted],
            ]}
          />
        </Card>
        {open ? (
          <ResolveForm dispute={d} />
        ) : (
          <Card title="Outcome">
            <Dl
              items={[
                ["Resolution", humanize(d.resolution)],
                ["Refund", d.refund?.formatted],
                ["Penalty", d.penalty?.formatted],
                ["Resolved", dateTime(d.resolved_at)],
              ]}
            />
          </Card>
        )}
      </div>

      {d.ticket && can("support:manage") && <TicketThread ticketId={d.ticket.id} />}
    </>
  );
}

function ResolveForm({ dispute }: { dispute: Dispute }) {
  const qc = useQueryClient();
  const [resolution, setResolution] = useState<Resolution | null>(null);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [key] = useState(() => crypto.randomUUID()); // retries can't refund twice

  const paid = dispute.booking.paid.amount_minor;
  const cap = dispute.booking.service_value.amount_minor;
  const minor = Math.round(Number(amount) * 100);
  const amountErr =
    resolution === "PARTIAL_REFUND"
      ? !(minor > 0 && minor < paid) && `More than ₹0 and less than ${dispute.booking.paid.formatted} (use full refund for all of it)`
      : resolution === "VENDOR_PENALTY"
        ? !(minor > 0 && minor <= cap) && `More than ₹0, at most ${dispute.booking.service_value.formatted}`
        : false;

  const m = useMutation({
    mutationFn: () =>
      post(
        `/admin/disputes/${dispute.id}/resolve`,
        {
          resolution,
          note: note.trim(),
          ...(resolution === "PARTIAL_REFUND" && { refund_minor: minor }),
          ...(resolution === "VENDOR_PENALTY" && { penalty_minor: minor }),
        },
        key,
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["dispute", dispute.id] });
      qc.invalidateQueries({ queryKey: ["disputes"] });
      qc.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });

  const valid = resolution && !amountErr && note.trim().length >= 10;

  return (
    <Card title="Resolve">
      <div className="space-y-4 text-sm">
        <fieldset className="space-y-2">
          <legend className="sr-only">Outcome</legend>
          {OUTCOMES.map((o) => (
            <label key={o.value} className={cx("flex cursor-pointer gap-2 rounded-md border p-2", resolution === o.value ? "border-indigo-500 bg-indigo-50 dark:bg-indigo-950" : "border-zinc-200 dark:border-zinc-700")}>
              <input type="radio" name="resolution" className="mt-1" checked={resolution === o.value} onChange={() => (setResolution(o.value), setAmount(""))} />
              <span>
                <span className="font-medium">{o.label}</span>
                <span className="block text-xs text-zinc-500">{o.help}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {(resolution === "PARTIAL_REFUND" || resolution === "VENDOR_PENALTY") && (
          <Label text={resolution === "PARTIAL_REFUND" ? "Refund to customer (₹)" : "Penalty on vendor (₹)"}>
            <Input type="number" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
            {amount && amountErr && <span className="text-xs text-red-600">{amountErr}</span>}
          </Label>
        )}
        <Label text="Decision note (sent to customer and vendor, min 10 characters)">
          <Textarea rows={4} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
        </Label>
        <ErrorBox error={m.error ? errorMessage(m.error) : null} />
        <div className="flex justify-end">
          <Button variant={resolution === "FULL_REFUND" || resolution === "VENDOR_PENALTY" ? "danger" : "primary"} disabled={!valid || m.isPending} onClick={() => m.mutate()}>
            {m.isPending ? "Resolving…" : "Resolve dispute"}
          </Button>
        </div>
      </div>
    </Card>
  );
}
