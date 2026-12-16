"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { RequirePerm } from "@/components/require-perm";
import { Button, Card, Dialog, Dl, Empty, ErrorBox, Input, Label, Loading, PageHeader, StatusBadge, Table, Td, Textarea } from "@/components/ui";
import { errorMessage, get, post, type Money } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date, dateTime, humanize, cap } from "@/lib/format";

type Customer = {
  id: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  status: string;
  deleted_at: string | null;
  locale: string;
  city: string | null;
  sign_in_methods: string[];
  phone_verified: boolean;
  email_verified: boolean;
  joined_at: string;
  last_login_at: string | null;
  counts: { events: number; reviews: number; tickets: number; open_refunds: number };
  bookings_by_status: Record<string, number>;
  money: { paid: Money; refunded: Money };
  recent_bookings: { id: string; code: string; status: string; payment_status: string; starts_at: string; vendor: string; total: Money }[];
};

type Action = "suspend" | "reactivate" | "anonymize";

export default function CustomerPage() {
  return (
    <RequirePerm perm="customer:read">
      <CustomerDetail />
    </RequirePerm>
  );
}

function CustomerDetail() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const [action, setAction] = useState<Action | null>(null);
  const { data: c, error, isLoading } = useQuery({ queryKey: ["customer", id], queryFn: () => get<Customer>(`/admin/customers/${id}`) });

  if (isLoading) return <Loading />;
  if (!c) return <ErrorBox error={error ?? "Customer not found"} />;
  const writable = can("customer:write") && !c.deleted_at;

  return (
    <>
      <Link href="/customers" className="text-sm text-zinc-500 hover:underline">← Customers</Link>
      <PageHeader
        title={c.name ?? "Unnamed customer"}
        sub={<span className="inline-flex items-center gap-2"><StatusBadge status={c.status} /> joined {date(c.joined_at)}</span>}
        actions={
          writable && (
            <div className="flex gap-2">
              {c.status === "ACTIVE" && <Button variant="danger" onClick={() => setAction("suspend")}>Suspend</Button>}
              {c.status === "SUSPENDED" && <Button onClick={() => setAction("reactivate")}>Reactivate</Button>}
              <Button variant="secondary" onClick={() => setAction("anonymize")}>Erase personal data</Button>
            </div>
          )
        }
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Profile">
          <Dl
            items={[
              ["Phone", c.phone ? `${c.phone}${c.phone_verified ? " ✓" : ""}` : null],
              ["Email", c.email ? `${c.email}${c.email_verified ? " ✓" : ""}` : null],
              ["City", c.city ? cap(c.city) : null],
              ["Language", c.locale],
              ["Sign-in methods", c.sign_in_methods.map(humanize).join(", ") || null],
              ["Last sign-in", dateTime(c.last_login_at)],
              ["Erased", c.deleted_at ? dateTime(c.deleted_at) : null],
            ]}
          />
        </Card>
        <Card title="Activity">
          <Dl
            items={[
              ["Paid", c.money.paid.formatted],
              ["Refunded", c.money.refunded.formatted],
              ["Bookings", Object.entries(c.bookings_by_status).map(([s, n]) => `${humanize(s)} ${n}`).join(" · ") || "None"],
              ["Events", c.counts.events],
              ["Reviews", c.counts.reviews],
              ["Support tickets", c.counts.tickets],
              ["Refunds in progress", c.counts.open_refunds],
            ]}
          />
        </Card>
      </div>

      <Card title="Recent bookings" className="mt-4" actions={can("booking:read") && <Link href="/bookings" className="text-xs text-indigo-600 hover:underline">All bookings</Link>}>
        {c.recent_bookings.length ? (
          <Table head={["Code", "Status", "Service date", "Vendor", "Total"]}>
            {c.recent_bookings.map((b) => (
              <tr key={b.id}>
                <Td><Link href={`/bookings/${b.id}`} className="font-mono text-xs text-indigo-700 hover:underline dark:text-indigo-400">{b.code}</Link></Td>
                <Td><StatusBadge status={b.status} /></Td>
                <Td className="whitespace-nowrap">{dateTime(b.starts_at)}</Td>
                <Td>{b.vendor}</Td>
                <Td className="tabular-nums">{b.total.formatted}</Td>
              </tr>
            ))}
          </Table>
        ) : (
          <Empty text="No bookings" />
        )}
      </Card>

      {action && <StatusDialog customer={c} action={action} onClose={() => setAction(null)} />}
    </>
  );
}

const COPY: Record<Action, { title: string; body: string; button: string }> = {
  suspend: { title: "Suspend customer", body: "They are signed out everywhere and can't sign in until reactivated. Existing bookings are not changed.", button: "Suspend" },
  reactivate: { title: "Reactivate customer", body: "They can sign in again.", button: "Reactivate" },
  anonymize: {
    title: "Erase personal data",
    body: "Removes name, phone, email and sign-in methods for good (DPDP erasure). Bookings and payment records stay, unlinked from the person. Not possible while bookings are active. This cannot be undone.",
    button: "Erase permanently",
  },
};

function StatusDialog({ customer, action, onClose }: { customer: Customer; action: Action; onClose: () => void }) {
  const qc = useQueryClient();
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState("");
  const copy = COPY[action];
  const m = useMutation({
    mutationFn: () => post(`/admin/customers/${customer.id}/${action}`, { reason: reason.trim() }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["customer", customer.id] });
      qc.invalidateQueries({ queryKey: ["customers"] });
      onClose();
    },
  });
  const ok = reason.trim().length >= 3 && (action !== "anonymize" || confirm === "ERASE");

  return (
    <Dialog open title={copy.title} onClose={onClose}>
      <div className="space-y-4 text-sm">
        <p className="text-zinc-600 dark:text-zinc-400">{copy.body}</p>
        <Label text="Reason (required, kept in the audit trail)">
          <Textarea rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Label>
        {action === "anonymize" && (
          <Label text="Type ERASE to confirm">
            <Input value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          </Label>
        )}
        <ErrorBox error={m.error ? errorMessage(m.error) : null} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant={action === "reactivate" ? "primary" : "danger"} disabled={m.isPending || !ok} onClick={() => m.mutate()}>
            {m.isPending ? "Saving…" : copy.button}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
