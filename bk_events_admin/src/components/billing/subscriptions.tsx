"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Button, Card, Dialog, Empty, ErrorBox, Label, Loading, Pager, Select, StatusBadge, Table, Td } from "@/components/ui";
import { errorMessage, get, post, type Page } from "@/lib/api";
import { perInterval, useAcceptedVendors, usePlans, vendorOptions, type PlatformSettings, type Subscription } from "@/lib/billing";
import { date } from "@/lib/format";
import { MarkPaidDialog } from "./mark-paid";
import { Plans } from "./plans";

const METHODS = [
  { value: "CASH", label: "Cash (or any payment made to you directly)" },
  { value: "ONLINE", label: "Online (the vendor pays in the vendor app)" },
];

export function Subscriptions({ vendor, onVendor }: { vendor: string; onVendor: (id: string) => void }) {
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const [paying, setPaying] = useState<Subscription | null>(null);
  const qc = useQueryClient();
  const vendors = useAcceptedVendors();
  const { data, error, isLoading } = useQuery({
    queryKey: ["billing", "subscriptions", vendor, status, page],
    queryFn: () => get<Page<Subscription>>("/admin/billing/subscriptions", { vendor_id: vendor, status, page, page_size: 20 }),
    placeholderData: keepPreviousData,
  });
  const cancel = useMutation({ mutationFn: (id: string) => post(`/admin/billing/subscriptions/${id}/cancel`), onSuccess: () => qc.invalidateQueries({ queryKey: ["billing"] }) });

  return (
    <div className="space-y-8">
      <Plans />
      <Card title="Subscription log" actions={<Button onClick={() => setAdding(true)}><Plus className="size-4" aria-hidden /> Add subscription</Button>}>
        <div className="mb-3 flex flex-wrap gap-2">
          <Select aria-label="Vendor" className="w-64" options={vendorOptions(vendors.data, "All vendors")} value={vendor} onChange={(e) => (onVendor(e.target.value), setPage(1))} />
          <Select aria-label="Status" className="w-52" options={["", "PENDING_PAYMENT", "ACTIVE", "EXPIRED", "CANCELLED"]} value={status} onChange={(e) => (setStatus(e.target.value), setPage(1))} />
        </div>
        <ErrorBox error={error ?? (cancel.error ? errorMessage(cancel.error) : null)} />
        {isLoading ? (
          <Loading />
        ) : !data?.data.length ? (
          <Empty text="No subscriptions here yet. Use “Add subscription” to give a vendor a plan." />
        ) : (
          <>
            <Table head={["Vendor", "Plan", "Amount", "Payment", "Runs", "Status", ""]}>
              {data.data.map((s) => (
                <tr key={s.id}>
                  <Td><Link href={`/vendors/${s.vendor.id}`} className="font-medium hover:underline">{s.vendor.name}</Link></Td>
                  <Td>{s.plan.name}<div className="text-xs text-zinc-500">per {perInterval(s.plan.interval)}</div></Td>
                  <Td className="tabular-nums">{s.amount.formatted}</Td>
                  <Td>
                    {s.method === "CASH" ? "Cash" : "Online"}
                    <div className="text-xs text-zinc-500">{s.paid_at ? `Paid ${date(s.paid_at)}` : "Not paid"}{s.reference && `, ${s.reference}`}</div>
                  </Td>
                  <Td className="whitespace-nowrap">{s.starts_at ? `${date(s.starts_at)} to ${date(s.ends_at)}` : "Starts when paid"}</Td>
                  <Td><StatusBadge status={s.status} /></Td>
                  <Td className="whitespace-nowrap">
                    {s.status === "PENDING_PAYMENT" && (
                      <div className="flex gap-2">
                        <Button variant="success" className="px-2.5 py-1.5 text-xs" onClick={() => setPaying(s)}>Set as paid</Button>
                        <Button variant="ghost" className="px-2.5 py-1.5 text-xs" disabled={cancel.isPending} onClick={() => confirm(`Cancel this unpaid subscription for ${s.vendor.name}?`) && cancel.mutate(s.id)}>Cancel</Button>
                      </div>
                    )}
                  </Td>
                </tr>
              ))}
            </Table>
            <Pager page={data.page.page} pageSize={data.page.page_size} total={data.page.total} onPage={setPage} />
          </>
        )}
      </Card>
      {adding && <AddSubscription vendor={vendor} onClose={() => setAdding(false)} />}
      {paying && (
        <MarkPaidDialog
          title={`Set as paid: ${paying.vendor.name}`}
          text={`${paying.amount.formatted} for ${paying.plan.name}. The plan starts now (or when the current one ends) and the vendor is shown to customers.`}
          path={`/admin/billing/subscriptions/${paying.id}/mark-paid`}
          body={{ method: paying.method }}
          onClose={() => setPaying(null)}
        />
      )}
    </div>
  );
}

function AddSubscription({ vendor, onClose }: { vendor: string; onClose: () => void }) {
  const qc = useQueryClient();
  const vendors = useAcceptedVendors();
  const plans = usePlans();
  const settings = useQuery({ queryKey: ["settings"], queryFn: () => get<PlatformSettings>("/admin/settings"), retry: false });
  const [planId, setPlanId] = useState("");
  const [vendorId, setVendorId] = useState(vendor);
  const [method, setMethod] = useState("CASH");
  // One key per form: a double click can never create two subscriptions.
  const [key] = useState(() => crypto.randomUUID());
  const active = (plans.data ?? []).filter((p) => p.is_active);
  const noGateway = method === "ONLINE" && settings.data && !settings.data.razorpay.configured;
  const m = useMutation({
    mutationFn: () => post("/admin/billing/subscriptions", { vendor_id: vendorId, plan_id: planId, method }, key),
    onSuccess: () => (qc.invalidateQueries({ queryKey: ["billing"] }), onClose()),
  });
  return (
    <Dialog open title="Add subscription" onClose={onClose}>
      <div className="space-y-4">
        {plans.data && !active.length && <p className="text-sm text-amber-800 dark:text-amber-300">There are no active plans yet. Close this and add one under “Plans” above first.</p>}
        <Label text="Plan">
          <Select value={planId} onChange={(e) => setPlanId(e.target.value)} options={[{ value: "", label: "Choose a plan" }, ...active.map((p) => ({ value: p.id, label: `${p.name}, ${p.price.formatted} per ${perInterval(p.interval)}` }))]} />
        </Label>
        <Label text="Vendor">
          <Select value={vendorId} onChange={(e) => setVendorId(e.target.value)} options={vendorOptions(vendors.data, "Choose a vendor")} />
        </Label>
        <Label text="How will they pay?">
          <Select value={method} onChange={(e) => setMethod(e.target.value)} options={METHODS} />
        </Label>
        <p className="text-xs text-zinc-500">It is added to the log as “Pending payment”. Use “Set as paid” there once you have the money.</p>
        {noGateway && <p className="text-sm text-amber-800 dark:text-amber-300">Online needs the Razorpay keys on the server. See Settings.</p>}
        <ErrorBox error={m.error ? errorMessage(m.error) : null} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Close</Button>
          <Button disabled={!planId || !vendorId || !!noGateway || m.isPending} onClick={() => m.mutate()}>{m.isPending ? "Adding…" : "Add subscription"}</Button>
        </div>
      </div>
    </Dialog>
  );
}
