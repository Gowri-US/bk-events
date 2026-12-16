"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { RequirePerm } from "@/components/require-perm";
import { Card, Empty, ErrorBox, Loading, PageHeader, Pager, Select, StatusBadge, Table, Td } from "@/components/ui";
import { get, type Money, type Page } from "@/lib/api";
import { ago, humanize } from "@/lib/format";

type DisputeRow = {
  id: string;
  status: string;
  reason: string;
  raised_by: string;
  booking: { id: string; code: string; vendor: string; customer: string | null; paid: Money };
  ticket: { id: string; code: string } | null;
  resolution: string | null;
  opened_at: string;
};

export default function DisputesPage() {
  return (
    <RequirePerm perm="dispute:resolve">
      <Disputes />
    </RequirePerm>
  );
}

function Disputes() {
  const [status, setStatus] = useState("ALL");
  const [page, setPage] = useState(1);
  const { data, error, isLoading } = useQuery({
    queryKey: ["disputes", status, page],
    queryFn: () => get<Page<DisputeRow>>("/admin/disputes", { status, page, page_size: 20 }),
    placeholderData: keepPreviousData,
  });

  return (
    <>
      <PageHeader title="Disputes" sub="Oldest first. The vendor's payout for a disputed booking is held until it is resolved." />
      <Card>
        <div className="mb-3">
          <Select
            aria-label="Status"
            className="w-48"
            options={[{ value: "ALL", label: "All" }, { value: "", label: "Open & under review" }, ...["OPEN", "UNDER_REVIEW", "RESOLVED", "REJECTED"].map((s) => ({ value: s, label: humanize(s) }))]}
            value={status}
            onChange={(e) => (setStatus(e.target.value), setPage(1))}
          />
        </div>
        <ErrorBox error={error} />
        {isLoading ? (
          <Loading />
        ) : !data?.data.length ? (
          <Empty text="No disputes" />
        ) : (
          <>
            <Table head={["Booking", "Reason", "Raised by", "Vendor / customer", "Paid", "Open for", "Status"]}>
              {data.data.map((d) => (
                <tr key={d.id} className="hover:bg-zinc-50 dark:hover:bg-zinc-800/50">
                  <Td>
                    <Link href={`/disputes/${d.id}`} className="font-mono text-xs font-medium text-indigo-700 hover:underline dark:text-indigo-400">{d.booking.code}</Link>
                    {d.ticket && <div className="text-xs text-zinc-500">{d.ticket.code}</div>}
                  </Td>
                  <Td>{humanize(d.reason)}</Td>
                  <Td>{humanize(d.raised_by)}</Td>
                  <Td>{d.booking.vendor}<div className="text-xs text-zinc-500">{d.booking.customer ?? "—"}</div></Td>
                  <Td className="tabular-nums">{d.booking.paid.formatted}</Td>
                  <Td className="whitespace-nowrap">{ago(d.opened_at)}</Td>
                  <Td>
                    <StatusBadge status={d.status} />
                    {d.resolution && <div className="mt-1 text-xs text-zinc-500">{humanize(d.resolution)}</div>}
                  </Td>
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
