"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { RequirePerm } from "@/components/require-perm";
import { Button, Card, Dialog, Empty, ErrorBox, Input, Label, Loading, PageHeader, Pager, Select, StatusBadge, Table, Td, Textarea } from "@/components/ui";
import { errorMessage, get, post, type Money, type Page } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { dateTime } from "@/lib/format";

type Payout = {
  id: string;
  amount: Money;
  status: string;
  utr: string | null;
  batch_id: string | null;
  requested_at: string;
  paid_at: string | null;
  note: string | null;
  vendor: { id: string; name: string };
  bank: { accountLast4: string; ifsc: string; holderName: string; status: string } | null;
  items: number;
};

type Action = "approve" | "mark-paid" | "fail" | "cancel";
type BatchResult = { batch_id: string; created: number; payout_ids: string[]; skipped: { vendor_id: string; reason: string }[] };

const STATUSES = ["", "REQUESTED", "APPROVED", "PROCESSING", "PAID", "FAILED", "CANCELLED"];

export default function PayoutsPage() {
  return (
    <RequirePerm perm="payment:read">
      <Payouts />
    </RequirePerm>
  );
}

function Payouts() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [acting, setActing] = useState<{ payout: Payout; action: Action } | null>(null);
  const [batch, setBatch] = useState<BatchResult | null>(null);

  const { data, error, isLoading } = useQuery({
    queryKey: ["payouts", status, page],
    queryFn: () => get<Page<Payout>>("/admin/payouts", { status, page, page_size: 20 }),
    placeholderData: keepPreviousData,
  });

  const generate = useMutation({
    mutationFn: () => post<BatchResult>("/admin/payouts/generate"),
    onSuccess: (r) => {
      setBatch(r);
      qc.invalidateQueries({ queryKey: ["payouts"] });
    },
  });

  const actionsFor = (p: Payout): Action[] => {
    const out: Action[] = [];
    if (p.status === "REQUESTED" && can("payout:approve")) out.push("approve");
    if ((p.status === "APPROVED" || p.status === "PROCESSING") && can("payout:execute")) out.push("mark-paid", "fail");
    if ((p.status === "REQUESTED" || p.status === "APPROVED") && can("payout:approve")) out.push("cancel");
    return out;
  };

  return (
    <>
      <PageHeader
        title="Payouts"
        sub="Vendors are paid for bookings 48 h after the event ends. Disputed bookings are held back."
        actions={
          can("payout:approve") && (
            <Button onClick={() => generate.mutate()} disabled={generate.isPending}>
              {generate.isPending ? "Generating…" : "Generate today's batch"}
            </Button>
          )
        }
      />
      <ErrorBox error={generate.error ? errorMessage(generate.error) : null} />
      {batch && (
        <Card className="mb-4" title={`Batch created: ${batch.created} payout(s)`} actions={<Button variant="ghost" onClick={() => setBatch(null)}>Dismiss</Button>}>
          {batch.skipped.length ? (
            <details className="text-sm">
              <summary className="cursor-pointer text-zinc-600 dark:text-zinc-400">{batch.skipped.length} vendor(s) skipped</summary>
              <ul className="mt-2 space-y-1">
                {batch.skipped.map((s) => (
                  <li key={s.vendor_id}>
                    <Link href={`/vendors/${s.vendor_id}`} className="text-indigo-700 hover:underline dark:text-indigo-400">{s.vendor_id.slice(0, 8)}</Link> — {s.reason}
                  </li>
                ))}
              </ul>
            </details>
          ) : (
            <p className="text-sm text-zinc-500">No vendors skipped.</p>
          )}
        </Card>
      )}

      <Card>
        <div className="mb-3">
          <Select aria-label="Status" className="w-48" options={STATUSES} value={status} onChange={(e) => (setStatus(e.target.value), setPage(1))} />
        </div>
        <ErrorBox error={error} />
        {isLoading ? (
          <Loading />
        ) : !data?.data.length ? (
          <Empty text="No payouts" />
        ) : (
          <>
            <Table head={["Vendor", "Amount", "Bank", "Requested", "Paid / note", "Status", ""]}>
              {data.data.map((p) => (
                <tr key={p.id}>
                  <Td>
                    <Link href={`/vendors/${p.vendor.id}`} className="font-medium text-indigo-700 hover:underline dark:text-indigo-400">{p.vendor.name}</Link>
                    <div className="text-xs text-zinc-500">{p.items} booking(s)</div>
                  </Td>
                  <Td className="font-medium tabular-nums">{p.amount.formatted}</Td>
                  <Td>
                    {p.bank ? (
                      <>
                        {p.bank.holderName}
                        <div className="text-xs text-zinc-500">••••{p.bank.accountLast4} · {p.bank.ifsc}</div>
                        {p.bank.status !== "VERIFIED" && <StatusBadge status={p.bank.status} />}
                      </>
                    ) : (
                      "—"
                    )}
                  </Td>
                  <Td className="whitespace-nowrap">{dateTime(p.requested_at)}</Td>
                  <Td>
                    {p.paid_at && <div className="whitespace-nowrap">{dateTime(p.paid_at)}</div>}
                    {p.utr && <div className="font-mono text-xs">UTR {p.utr}</div>}
                    {p.note && <div className="text-xs text-zinc-500">{p.note}</div>}
                  </Td>
                  <Td><StatusBadge status={p.status} /></Td>
                  <Td>
                    <div className="flex flex-wrap justify-end gap-1">
                      {actionsFor(p).map((a) => (
                        <Button key={a} variant={a === "fail" || a === "cancel" ? "secondary" : "primary"} className="px-2 py-1 text-xs" onClick={() => setActing({ payout: p, action: a })}>
                          {LABEL[a]}
                        </Button>
                      ))}
                    </div>
                  </Td>
                </tr>
              ))}
            </Table>
            <Pager page={data.page.page} pageSize={data.page.page_size} total={data.page.total} onPage={setPage} />
          </>
        )}
      </Card>

      {acting && <ActionDialog {...acting} onClose={() => setActing(null)} />}
    </>
  );
}

const LABEL: Record<Action, string> = { approve: "Approve", "mark-paid": "Mark paid", fail: "Mark failed", cancel: "Cancel" };

function ActionDialog({ payout, action, onClose }: { payout: Payout; action: Action; onClose: () => void }) {
  const qc = useQueryClient();
  const [utr, setUtr] = useState("");
  const [reason, setReason] = useState("");
  const utrOk = /^[A-Za-z0-9]{6,40}$/.test(utr.trim());
  const reasonOk = reason.trim().length >= 3;

  const m = useMutation({
    mutationFn: () =>
      post(`/admin/payouts/${payout.id}/${action}`, action === "mark-paid" ? { utr: utr.trim() } : action === "approve" ? undefined : { reason: reason.trim() }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["payouts"] });
      qc.invalidateQueries({ queryKey: ["dashboard"] });
      onClose();
    },
  });

  const valid = action === "approve" || (action === "mark-paid" ? utrOk : reasonOk);
  const text: Record<Action, string> = {
    approve: "Approve this payout for transfer. Someone with execute rights then sends the money and records the UTR.",
    "mark-paid": "Record the bank transfer. This settles the vendor's balance in the ledger. Above ₹5,00,000 a different admin from the approver must do this.",
    fail: "The transfer bounced or was rejected. The amount goes back to the vendor's balance for the next batch.",
    cancel: "Cancel before any money is sent. The amount stays in the vendor's balance.",
  };

  return (
    <Dialog open title={`${LABEL[action]} — ${payout.vendor.name} · ${payout.amount.formatted}`} onClose={onClose}>
      <div className="space-y-4 text-sm">
        <p className="text-zinc-600 dark:text-zinc-400">{text[action]}</p>
        {payout.bank && (
          <p>
            To {payout.bank.holderName}, ••••{payout.bank.accountLast4}, {payout.bank.ifsc}
          </p>
        )}
        {action === "mark-paid" && (
          <Label text="UTR / bank reference">
            <Input value={utr} maxLength={40} autoFocus onChange={(e) => setUtr(e.target.value)} className="font-mono" />
            {utr && !utrOk && <span className="text-xs text-red-600">6–40 letters or digits</span>}
          </Label>
        )}
        {(action === "fail" || action === "cancel") && (
          <Label text="Reason (required)">
            <Textarea rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Label>
        )}
        <ErrorBox error={m.error ? errorMessage(m.error) : null} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Close</Button>
          <Button variant={action === "fail" || action === "cancel" ? "danger" : "primary"} disabled={m.isPending || !valid} onClick={() => m.mutate()}>
            {m.isPending ? "Saving…" : LABEL[action]}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
