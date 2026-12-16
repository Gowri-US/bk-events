"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useParams } from "next/navigation";
import { RequirePerm } from "@/components/require-perm";
import { TICKET_PRIORITIES, TICKET_STATUSES, TicketThread, useAgents, useTicket, type Ticket } from "@/components/ticket-thread";
import { Button, Card, Dl, ErrorBox, Label, Loading, PageHeader, Select, StatusBadge } from "@/components/ui";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { dateTime, humanize } from "@/lib/format";

export default function TicketPage() {
  return (
    <RequirePerm perm="support:manage">
      <TicketDetail />
    </RequirePerm>
  );
}

function TicketDetail() {
  const { id } = useParams<{ id: string }>();
  const { data: t, error, isLoading } = useTicket(id);

  if (isLoading) return <Loading />;
  if (!t) return <ErrorBox error={error ?? "Ticket not found"} />;
  const overdue = !!t.sla_due_at && new Date(t.sla_due_at) < new Date() && !["RESOLVED", "CLOSED"].includes(t.status);

  return (
    <>
      <Link href="/tickets" className="text-sm text-zinc-500 hover:underline">← Support tickets</Link>
      <PageHeader
        title={t.subject}
        sub={
          <span className="inline-flex flex-wrap items-center gap-2">
            <span className="font-mono">{t.code}</span> <StatusBadge status={t.status} /> <StatusBadge status={t.priority} /> {humanize(t.category)} · opened {dateTime(t.created_at)}
          </span>
        }
      />
      {overdue && <p className="mb-4 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950 dark:text-red-300">First response was due {dateTime(t.sla_due_at)}.</p>}

      <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
        <div className="min-w-0 [&>section]:mt-0">
          <TicketThread ticketId={t.id} title="Conversation" allowStatus />
        </div>
        <div className="space-y-4">
          <Manage ticket={t} />
          <Card title="Raised by">
            <Dl
              items={[
                ["Name", t.opener.type === "CUSTOMER" ? <Link key="c" href={`/customers/${t.opener.id}`} className="text-indigo-700 hover:underline dark:text-indigo-400">{t.opener.fullName ?? "—"}</Link> : t.opener.fullName],
                ["Type", humanize(t.opener.type)],
                ["Phone", t.opener.phone],
                ["Email", t.opener.email],
              ]}
            />
          </Card>
          {(t.booking_id || t.dispute) && (
            <Card title="Related">
              <div className="space-y-2 text-sm">
                {t.booking_id && <Link href={`/bookings/${t.booking_id}`} className="block text-indigo-700 hover:underline dark:text-indigo-400">Open booking</Link>}
                {t.dispute && (
                  <div className="flex items-center justify-between gap-2">
                    <Link href={`/disputes/${t.dispute.id}`} className="text-indigo-700 hover:underline dark:text-indigo-400">Dispute: {humanize(t.dispute.reason)}</Link>
                    <StatusBadge status={t.dispute.status} />
                  </div>
                )}
              </div>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}

function Manage({ ticket: t }: { ticket: Ticket }) {
  const qc = useQueryClient();
  const { me } = useAuth();
  const agents = useAgents();
  const m = useMutation({
    mutationFn: (patch: { status?: string; priority?: string; assignee_id?: string | null }) => api("PATCH", `/admin/tickets/${t.id}`, { body: patch }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["ticket", t.id] });
      qc.invalidateQueries({ queryKey: ["tickets"] });
    },
  });
  const disputeOpen = t.dispute && (t.dispute.status === "OPEN" || t.dispute.status === "UNDER_REVIEW");

  return (
    <Card title="Manage">
      <div className="space-y-3 text-sm">
        <Label text="Status">
          <Select value={t.status} disabled={m.isPending} onChange={(e) => m.mutate({ status: e.target.value })} options={TICKET_STATUSES} />
        </Label>
        {disputeOpen && <p className="text-xs text-zinc-500">Resolve the dispute before resolving or closing this ticket.</p>}
        <Label text="Priority (changes the response deadline)">
          <Select value={t.priority} disabled={m.isPending} onChange={(e) => m.mutate({ priority: e.target.value })} options={TICKET_PRIORITIES} />
        </Label>
        <Label text="Assignee">
          <Select
            value={t.assignee_id ?? ""}
            disabled={m.isPending}
            onChange={(e) => m.mutate({ assignee_id: e.target.value || null })}
            options={[{ value: "", label: "Unassigned" }, ...(agents.data ?? []).map((a) => ({ value: a.id, label: a.id === me?.id ? `${a.name ?? a.email} (you)` : (a.name ?? a.email ?? a.id) }))]}
          />
        </Label>
        {t.assignee_id !== me?.id && me && (
          <Button variant="secondary" className="w-full" disabled={m.isPending} onClick={() => m.mutate({ assignee_id: me.id })}>Assign to me</Button>
        )}
        <ErrorBox error={m.error ? errorMessage(m.error) : null} />
      </div>
    </Card>
  );
}
