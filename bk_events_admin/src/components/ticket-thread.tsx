"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Paperclip } from "lucide-react";
import { useState } from "react";
import { Button, Card, cx, Empty, ErrorBox, Loading, Select, StatusBadge, Textarea } from "@/components/ui";
import { errorMessage, get, post } from "@/lib/api";
import { dateTime, humanize } from "@/lib/format";

export type Ticket = {
  id: string;
  code: string;
  subject: string;
  category: string;
  priority: string;
  status: string;
  booking_id: string | null;
  sla_due_at: string | null;
  created_at: string;
  opener: { id: string; fullName: string | null; phone: string | null; email: string | null; type: string };
  assignee_id: string | null;
  dispute: { id: string; status: string; reason: string; resolution: string | null; refund_minor: number | null } | null;
  messages: { id: string; from: string; body: string; internal: boolean; attachments: { mime: string; url: string }[]; at: string }[];
};

export const TICKET_STATUSES = ["OPEN", "IN_PROGRESS", "PENDING_USER", "RESOLVED", "CLOSED"];
export const TICKET_PRIORITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"];

export const useTicket = (id: string) => useQuery({ queryKey: ["ticket", id], queryFn: () => get<Ticket>(`/admin/tickets/${id}`) });

/** Ticket conversation with public reply / internal note. Public replies default the ticket to "pending user". */
export function TicketThread({ ticketId, title, allowStatus = false }: { ticketId: string; title?: string; allowStatus?: boolean }) {
  const qc = useQueryClient();
  const { data: t, error, isLoading } = useTicket(ticketId);
  const [body, setBody] = useState("");
  const [internal, setInternal] = useState(false);
  const [after, setAfter] = useState("");
  const send = useMutation({
    mutationFn: () => post(`/admin/tickets/${ticketId}/messages`, { body: body.trim(), internal, ...(after && { status: after }) }),
    onSuccess: () => {
      setBody("");
      setAfter("");
      qc.invalidateQueries({ queryKey: ["ticket", ticketId] });
      qc.invalidateQueries({ queryKey: ["tickets"] });
    },
  });

  return (
    <Card title={title ?? `Conversation${t ? ` · ${t.code}` : ""}`} className="mt-4" actions={t && <span className="flex gap-1"><StatusBadge status={t.status} /><StatusBadge status={t.priority} /></span>}>
      <ErrorBox error={error} />
      {isLoading ? (
        <Loading />
      ) : !t?.messages.length ? (
        <Empty text="No messages" />
      ) : (
        <ol className="space-y-3 text-sm">
          {t.messages.map((m) => (
            <li
              key={m.id}
              className={cx(
                "rounded-md border p-3",
                m.internal ? "border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950" : m.from === "support" ? "ml-6 border-indigo-200 bg-indigo-50/50 dark:border-indigo-900 dark:bg-indigo-950/40" : "mr-6 border-zinc-200 dark:border-zinc-800",
              )}
            >
              <div className="mb-1 text-xs text-zinc-500">
                {m.from === "you" ? humanize(t.opener.type) : humanize(m.from)}
                {m.internal && " · internal note"} · {dateTime(m.at)}
              </div>
              <p className="whitespace-pre-wrap">{m.body}</p>
              {m.attachments.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {m.attachments.map((a, i) => (
                    <a key={i} href={a.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-indigo-700 hover:underline dark:text-indigo-400">
                      <Paperclip className="size-3" aria-hidden /> {a.mime.split("/")[1] ?? "file"} {i + 1}
                    </a>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
      <div className="mt-4 space-y-2">
        <Textarea rows={3} maxLength={4000} placeholder={internal ? "Internal note (staff only)" : "Reply to the person who raised it (they are notified)"} value={body} onChange={(e) => setBody(e.target.value)} />
        <ErrorBox error={send.error ? errorMessage(send.error) : null} />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} /> Internal note
            </label>
            {allowStatus && (
              <Select
                aria-label="Status after sending"
                className="w-52 py-1"
                value={after}
                onChange={(e) => setAfter(e.target.value)}
                options={[{ value: "", label: internal ? "Keep status" : "Then: pending user" }, ...["IN_PROGRESS", "PENDING_USER"].map((s) => ({ value: s, label: `Then: ${humanize(s)}` }))]}
              />
            )}
          </div>
          <Button variant="secondary" disabled={!body.trim() || send.isPending} onClick={() => send.mutate()}>
            {send.isPending ? "Sending…" : internal ? "Add note" : "Send reply"}
          </Button>
        </div>
      </div>
    </Card>
  );
}

export type Agent = { id: string; name: string | null; email: string | null };
/** Support staff for the assignee picker / names. */
export const useAgents = () => useQuery({ queryKey: ["agents"], queryFn: () => get<Agent[]>("/admin/support/agents"), staleTime: 5 * 60_000 });
