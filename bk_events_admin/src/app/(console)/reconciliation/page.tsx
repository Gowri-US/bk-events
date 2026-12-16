"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import { useState } from "react";
import { RequirePerm } from "@/components/require-perm";
import { Button, Card, cx, Dialog, Empty, ErrorBox, Input, Label, Loading, PageHeader, Pager, Select, StatusBadge, Table, Td, Textarea } from "@/components/ui";
import { errorMessage, get, post, type Money, type Page } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { dateTime, humanize, rupees } from "@/lib/format";

type Run = { date: string; status: string; summary: Record<string, number> | null; error: string | null; started_at: string; finished_at: string | null };
type Item = {
  id: string;
  date: string;
  kind: "PAYMENT" | "REFUND" | "SETTLEMENT_FEE";
  gateway_entity_id: string;
  local_id: string | null;
  status: string;
  detail: Record<string, unknown> | null;
  fee: Money | null;
  resolved_at: string | null;
};

const REASONS: Record<string, string> = {
  missing_at_gateway: "We recorded it as captured but Razorpay does not have it",
  captured_locally_not_at_gateway: "Captured in our records but not at Razorpay",
  amount_mismatch: "Amount differs between Razorpay and our records",
  unknown_order: "Razorpay payment for an order we do not know",
  missed_capture: "Captured at Razorpay but we missed the webhook (repaired)",
  ok_prior_day_order: "Matched (order from an earlier day)",
};

/** Razorpay dashboard deep link for a gateway entity id (pay_…, rfnd_…). */
function dashboardUrl(id: string): string | null {
  if (id.startsWith("pay_")) return `https://dashboard.razorpay.com/app/payments/${id}`;
  if (id.startsWith("rfnd_")) return `https://dashboard.razorpay.com/app/refunds/${id}`;
  return null;
}

const istYesterday = () => new Date(Date.now() + 5.5 * 3_600_000 - 86_400_000).toISOString().slice(0, 10);

export default function ReconciliationPage() {
  return (
    <RequirePerm perm="payment:read">
      <Reconciliation />
    </RequirePerm>
  );
}

function Reconciliation() {
  const { can } = useAuth();
  const [date, setDate] = useState("");
  const [status, setStatus] = useState("ALL");
  const [page, setPage] = useState(1);
  const [resolving, setResolving] = useState<Item | null>(null);

  const runs = useQuery({ queryKey: ["recon-runs"], queryFn: () => get<Run[]>("/admin/reconciliation/runs") });
  const items = useQuery({
    queryKey: ["recon-items", status, date, page],
    queryFn: () => get<Page<Item>>("/admin/reconciliation/items", { status, date, page, page_size: 50 }),
    placeholderData: keepPreviousData,
  });

  return (
    <>
      <PageHeader
        title="Reconciliation"
        sub="Every morning after 06:00 IST we compare the previous day's Razorpay payments, refunds and settlement fees with our records. Missed webhooks are repaired automatically; anything else lands here as a mismatch."
      />

      {can("refund:approve") && <RunNow />}

      <div className="grid gap-4 xl:grid-cols-[22rem_1fr]">
        <Card title="Daily runs">
          <ErrorBox error={runs.error} />
          {runs.isLoading ? (
            <Loading />
          ) : !runs.data?.length ? (
            <Empty text="No runs yet" />
          ) : (
            <ul className="divide-y divide-zinc-100 text-sm dark:divide-zinc-800">
              {runs.data.map((r) => {
                const s = r.summary ?? {};
                return (
                  <li key={r.date}>
                    <button
                      className={cx("w-full px-2 py-2 text-left hover:bg-zinc-50 dark:hover:bg-zinc-800/50", date === r.date && "bg-indigo-50 dark:bg-indigo-950")}
                      onClick={() => (setDate(date === r.date ? "" : r.date), setPage(1))}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium">{r.date}</span>
                        <StatusBadge status={r.status} />
                      </div>
                      {r.error ? (
                        <div className="text-xs text-red-600">{r.error}</div>
                      ) : (
                        <div className="text-xs text-zinc-500">
                          {s.MATCHED ?? 0} matched · {s.REPAIRED ?? 0} repaired ·{" "}
                          <span className={cx((s.MISMATCH ?? 0) > 0 && "font-medium text-red-700 dark:text-red-400")}>{s.MISMATCH ?? 0} mismatch</span>
                          {s.fees_posted ? ` · ${s.fees_posted} fees ${rupees(s.fees_minor ?? 0)}` : ""}
                        </div>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card
          title={date ? `Items for ${date}` : "Items"}
          actions={
            <div className="flex items-center gap-2">
              {date && <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => (setDate(""), setPage(1))}>All days</Button>}
              <Select
                aria-label="Status"
                className="w-40 py-1"
                value={status}
                onChange={(e) => (setStatus(e.target.value), setPage(1))}
                options={[{ value: "ALL", label: "All" }, { value: "MISMATCH", label: "Open mismatches" }, ...["REPAIRED", "RESOLVED", "MATCHED", "IGNORED"].map((s) => ({ value: s, label: humanize(s) }))]}
              />
            </div>
          }
        >
          <ErrorBox error={items.error} />
          {items.isLoading ? (
            <Loading />
          ) : !items.data?.data.length ? (
            <Empty text={status === "MISMATCH" ? "No open mismatches" : "Nothing here"} />
          ) : (
            <>
              <Table head={["Day", "Type", "Razorpay id", "Problem", "Status", ""]}>
                {items.data.data.map((i) => {
                  const reason = typeof i.detail?.reason === "string" ? i.detail.reason : null;
                  const note = typeof i.detail?.resolution_note === "string" ? i.detail.resolution_note : null;
                  const link = dashboardUrl(i.gateway_entity_id);
                  return (
                    <tr key={i.id}>
                      <Td className="whitespace-nowrap">{i.date}</Td>
                      <Td>{humanize(i.kind)}{i.fee && <div className="text-xs text-zinc-500">fee {i.fee.formatted}</div>}</Td>
                      <Td>
                        {link ? (
                          <a href={link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-mono text-xs text-indigo-700 hover:underline dark:text-indigo-400">
                            {i.gateway_entity_id} <ExternalLink className="size-3" aria-hidden />
                          </a>
                        ) : (
                          <span className="font-mono text-xs">{i.gateway_entity_id}</span>
                        )}
                        {i.local_id && <div className="font-mono text-xs text-zinc-500" title="Our record id">ours: {i.local_id.slice(0, 8)}…</div>}
                      </Td>
                      <Td className="max-w-sm">
                        {reason ? (REASONS[reason] ?? humanize(reason)) : "—"}
                        <Details detail={i.detail} />
                        {note && <div className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">Resolution: {note}</div>}
                      </Td>
                      <Td>
                        <StatusBadge status={i.status} />
                        {i.resolved_at && <div className="text-xs text-zinc-500">{dateTime(i.resolved_at)}</div>}
                      </Td>
                      <Td>
                        {i.status === "MISMATCH" && can("refund:approve") && (
                          <Button variant="secondary" className="px-2 py-1 text-xs" onClick={() => setResolving(i)}>Resolve</Button>
                        )}
                      </Td>
                    </tr>
                  );
                })}
              </Table>
              <Pager page={items.data.page.page} pageSize={items.data.page.page_size} total={items.data.page.total} onPage={setPage} />
            </>
          )}
        </Card>
      </div>

      {resolving && <ResolveDialog item={resolving} onClose={() => setResolving(null)} />}
    </>
  );
}

/** Extra gateway/local values captured with the mismatch (amounts, statuses), minus the reason/note shown elsewhere. */
function Details({ detail }: { detail: Record<string, unknown> | null }) {
  const rest = Object.entries(detail ?? {}).filter(([k, v]) => k !== "reason" && k !== "resolution_note" && v !== null && v !== undefined);
  if (!rest.length) return null;
  return (
    <div className="mt-1 text-xs text-zinc-500">
      {rest.map(([k, v]) => `${humanize(k)}: ${k.endsWith("_minor") && typeof v === "number" ? rupees(v) : typeof v === "object" ? JSON.stringify(v) : String(v)}`).join(" · ")}
    </div>
  );
}

function RunNow() {
  const qc = useQueryClient();
  const [date, setDate] = useState(istYesterday);
  const [force, setForce] = useState(false);
  const m = useMutation({
    mutationFn: () => post<{ date: string; status: string; summary: Record<string, number> }>("/admin/reconciliation/run", { date, force }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["recon-runs"] });
      qc.invalidateQueries({ queryKey: ["recon-items"] });
    },
  });
  return (
    <Card className="mb-4">
      <div className="flex flex-wrap items-end gap-3 text-sm">
        <Label text="Run for day (IST)"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Label>
        <label className="flex items-center gap-2 pb-2"><input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} /> Re-run even if already done</label>
        <Button className="mb-0.5" disabled={!date || m.isPending} onClick={() => m.mutate()}>{m.isPending ? "Running… (can take a minute)" : "Run reconciliation"}</Button>
        {m.data && (
          <span className="pb-2 text-zinc-600 dark:text-zinc-400">
            {m.data.date}: {humanize(m.data.status)} — {m.data.summary?.MISMATCH ?? 0} mismatch(es)
          </span>
        )}
      </div>
      <div className="mt-2"><ErrorBox error={m.error ? errorMessage(m.error) : null} /></div>
    </Card>
  );
}

function ResolveDialog({ item, onClose }: { item: Item; onClose: () => void }) {
  const qc = useQueryClient();
  const [note, setNote] = useState("");
  const m = useMutation({
    mutationFn: () => post(`/admin/reconciliation/items/${item.id}/resolve`, { note: note.trim() }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["recon-items"] });
      onClose();
    },
  });
  return (
    <Dialog open title={`Resolve ${item.gateway_entity_id}`} onClose={onClose}>
      <div className="space-y-4 text-sm">
        <p className="text-zinc-600 dark:text-zinc-400">
          Marking it resolved changes no money. Fix the cause first (e.g. refund on the Razorpay dashboard, or correct the booking), then record what you did.
        </p>
        <Label text="What was done (required)">
          <Textarea rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
        </Label>
        <ErrorBox error={m.error ? errorMessage(m.error) : null} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button disabled={note.trim().length < 5 || m.isPending} onClick={() => m.mutate()}>{m.isPending ? "Saving…" : "Mark resolved"}</Button>
        </div>
      </div>
    </Dialog>
  );
}
