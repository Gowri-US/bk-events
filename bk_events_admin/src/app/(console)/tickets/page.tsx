"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { RequirePerm } from "@/components/require-perm";
import { TICKET_PRIORITIES, TICKET_STATUSES, useAgents } from "@/components/ticket-thread";
import { Card, cx, Empty, ErrorBox, Loading, PageHeader, Pager, Select, StatusBadge, Table, Td } from "@/components/ui";
import { get, type Page } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { dateTime, humanize } from "@/lib/format";

type TicketRow = {
  id: string;
  code: string;
  subject: string;
  category: string;
  priority: string;
  status: string;
  opener: { name: string | null; type: string };
  assignee_id: string | null;
  sla_due_at: string | null;
  overdue: boolean;
};


export default function TicketsPage() {
  return (
    <RequirePerm perm="support:manage">
      <Tickets />
    </RequirePerm>
  );
}

function Tickets() {
  const { me } = useAuth();
  const agents = useAgents();
  const [f, setF] = useState({ status: "ALL", priority: "", assignee: "", overdue: "" });
  const [page, setPage] = useState(1);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => (setF((s) => ({ ...s, [k]: e.target.value })), setPage(1));
  const { data, error, isLoading } = useQuery({
    queryKey: ["tickets", f, page],
    queryFn: () => get<Page<TicketRow>>("/admin/tickets", { ...f, page, page_size: 20 }),
    placeholderData: keepPreviousData,
  });
  const agentName = (id: string | null) => (!id ? "Unassigned" : id === me?.id ? "You" : (agents.data?.find((a) => a.id === id)?.name ?? "Staff"));

  return (
    <>
      <PageHeader title="Support tickets" sub="Sorted by first-response deadline. Replying stops the clock." />
      <Card>
        <div className="mb-3 flex flex-wrap gap-2">
          <Select aria-label="Status" className="w-44" value={f.status} onChange={set("status")} options={[{ value: "ALL", label: "All" }, { value: "", label: "All unresolved" }, ...TICKET_STATUSES.map((s) => ({ value: s, label: humanize(s) }))]} />
          <Select aria-label="Priority" className="w-36" value={f.priority} onChange={set("priority")} options={["", ...TICKET_PRIORITIES]} />
          <Select aria-label="Assignee" className="w-40" value={f.assignee} onChange={set("assignee")} options={[{ value: "", label: "Anyone" }, { value: "me", label: "Assigned to me" }, { value: "unassigned", label: "Unassigned" }]} />
          <Select aria-label="Deadline" className="w-40" value={f.overdue} onChange={set("overdue")} options={[{ value: "", label: "Any deadline" }, { value: "true", label: "Overdue only" }]} />
        </div>
        <ErrorBox error={error} />
        {isLoading ? (
          <Loading />
        ) : !data?.data.length ? (
          <Empty text="No tickets match" />
        ) : (
          <>
            <Table head={["Ticket", "Priority", "From", "Category", "Assignee", "Respond by", "Status"]}>
              {data.data.map((t) => (
                <tr key={t.id} className="hover:bg-zinc-50 dark:hover:bg-zinc-800/50">
                  <Td>
                    <Link href={`/tickets/${t.id}`} className="font-medium text-indigo-700 hover:underline dark:text-indigo-400">{t.subject}</Link>
                    <div className="font-mono text-xs text-zinc-500">{t.code}</div>
                  </Td>
                  <Td><StatusBadge status={t.priority} /></Td>
                  <Td>{t.opener.name ?? "—"}<div className="text-xs text-zinc-500">{humanize(t.opener.type)}</div></Td>
                  <Td>{humanize(t.category)}</Td>
                  <Td>{agentName(t.assignee_id)}</Td>
                  <Td className={cx("whitespace-nowrap", t.overdue && "font-medium text-red-700 dark:text-red-400")}>
                    {t.sla_due_at ? dateTime(t.sla_due_at) : "Answered"}
                    {t.overdue && <div className="text-xs">Overdue</div>}
                  </Td>
                  <Td><StatusBadge status={t.status} /></Td>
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
