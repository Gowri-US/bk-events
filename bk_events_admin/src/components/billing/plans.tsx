"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { Button, Card, cx, Dialog, Empty, ErrorBox, Input, Label, Loading, Select, StatusBadge, Textarea } from "@/components/ui";
import { errorMessage, patch, post } from "@/lib/api";
import { perInterval, usePlans, type Plan } from "@/lib/billing";

const RUNS: Record<Plan["interval"], string> = { MONTHLY: "1 month", QUARTERLY: "3 months", YEARLY: "1 year" };
const INTERVALS = [
  { value: "MONTHLY", label: "Month" },
  { value: "QUARTERLY", label: "3 months" },
  { value: "YEARLY", label: "Year" },
];
const MAX_FEATURES = 12;
const lines = (text: string) => text.split("\n").map((l) => l.trim()).filter(Boolean);

/** What vendors can buy, one card per plan. */
export function Plans() {
  const [editing, setEditing] = useState<Plan | "new" | null>(null);
  const { data, error, isLoading } = usePlans();
  return (
    <section aria-labelledby="plans-title">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="plans-title" className="text-lg font-semibold">Plans</h2>
          <p className="text-sm text-zinc-500">What vendors can buy, and at what price (GST included).</p>
        </div>
        <Button onClick={() => setEditing("new")}><Plus className="size-4" aria-hidden /> Add plan</Button>
      </div>
      <ErrorBox error={error} />
      {isLoading ? (
        <Loading />
      ) : !data?.length ? (
        <Card><Empty text="No plans yet. Add one with its price, then give it to vendors." /></Card>
      ) : (
        <ul className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
          {data.map((p) => (
            <li key={p.id}><PlanCard plan={p} onEdit={() => setEditing(p)} /></li>
          ))}
        </ul>
      )}
      {editing && <PlanDialog plan={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </section>
  );
}

type Shown = Pick<Plan, "name" | "interval" | "commission_bps" | "features" | "is_active">;

function PlanCard({ plan, onEdit }: { plan: Plan; onEdit: () => void }) {
  return (
    <article className={cx("flex h-full flex-col rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-900", !plan.is_active && "opacity-70")}>
      <PlanFace plan={plan} price={plan.price.formatted} />
      <footer className="mt-auto flex items-center justify-between gap-3 pt-5">
        <div className="flex items-center gap-2.5 text-sm">
          <span><b className="tabular-nums">{plan.active_vendors ?? 0}</b> active {plan.active_vendors === 1 ? "vendor" : "vendors"}</span>
          {!plan.is_active && <StatusBadge status="INACTIVE" label="Not on sale" />}
        </div>
        <Button variant="secondary" aria-label={`Edit ${plan.name}`} onClick={onEdit}><Pencil className="size-4" aria-hidden /> Edit</Button>
      </footer>
    </article>
  );
}

/** Same face on the page and in the form's preview. */
function PlanFace({ plan, price }: { plan: Shown; price: string }) {
  const ticks = [...(plan.features ?? []), plan.commission_bps ? `${plan.commission_bps / 100}% commission on bookings` : "No commission on bookings"];
  return (
    <>
      <h3 className="text-lg font-semibold break-words">{plan.name || "Plan name"}</h3>
      <p className="mt-2 flex flex-wrap items-baseline gap-x-1.5">
        <span className="text-4xl font-bold tracking-tight tabular-nums">{price}</span>
        <span className="text-sm text-zinc-500">/ {perInterval(plan.interval)}</span>
      </p>
      <p className="mt-1 text-sm text-zinc-500">{RUNS[plan.interval]} of visibility in the customer app per payment</p>
      <ul className="mt-4 space-y-2 border-b border-zinc-200 pb-5 text-sm dark:border-zinc-800">
        {ticks.map((f, i) => (
          <li key={`${i}-${f}`} className="flex gap-2.5">
            <Check className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
            <span className="min-w-0 break-words">{f}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

function PlanDialog({ plan, onClose }: { plan: Plan | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(plan?.name ?? "");
  const [price, setPrice] = useState(plan ? String(plan.price.amount_minor / 100) : "");
  const [interval, setInterval] = useState<Plan["interval"]>(plan?.interval ?? "MONTHLY");
  const [commission, setCommission] = useState(plan ? String(plan.commission_bps / 100) : "0");
  const [features, setFeatures] = useState((plan?.features ?? []).join("\n"));
  const [active, setActive] = useState(plan?.is_active ?? true);
  const list = lines(features);
  const body = { name: name.trim(), price_minor: Math.round(Number(price) * 100), interval, commission_bps: Math.round(Number(commission) * 100), features: list, is_active: active };
  const featureError = list.length > MAX_FEATURES ? `Use up to ${MAX_FEATURES} lines.` : list.some((l) => l.length > 80) ? "Keep each line under 80 characters." : null;
  const valid = body.name.length >= 2 && price !== "" && body.price_minor >= 0 && body.commission_bps >= 0 && body.commission_bps <= 3000 && !featureError;
  const m = useMutation({
    mutationFn: () => (plan ? patch(`/admin/billing/plans/${plan.id}`, body) : post("/admin/billing/plans", body)),
    onSuccess: () => (qc.invalidateQueries({ queryKey: ["billing", "plans"] }), onClose()),
  });
  const shownPrice = `₹${(Number(price) || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
  return (
    <Dialog open title={plan ? `Edit ${plan.name}` : "Add plan"} onClose={onClose}>
      <div className="space-y-4">
        <Label text="Plan name"><Input value={name} maxLength={60} placeholder="Growth" onChange={(e) => setName(e.target.value)} /></Label>
        <div className="grid grid-cols-2 gap-3">
          <Label text="Price in ₹ (incl. GST)"><Input type="number" min={0} value={price} onChange={(e) => setPrice(e.target.value)} /></Label>
          <Label text="Paid every"><Select value={interval} onChange={(e) => setInterval(e.target.value as Plan["interval"])} options={INTERVALS} /></Label>
        </div>
        <Label text="What the vendor gets, one per line">
          <Textarea rows={5} value={features} placeholder={"Up to 10 listings\nHigher place in search\nPhone support"} onChange={(e) => setFeatures(e.target.value)} />
        </Label>
        {featureError && <p className="-mt-2 text-xs text-red-600">{featureError}</p>}
        <p className="-mt-2 text-xs text-zinc-500">Shown to vendors as a list. The app does not check these limits for you.</p>
        <Label text="Commission still charged on bookings, % (0 = none)"><Input type="number" min={0} max={30} step={0.01} value={commission} onChange={(e) => setCommission(e.target.value)} /></Label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-indigo-700" checked={active} onChange={(e) => setActive(e.target.checked)} /> Vendors can be given this plan</label>
        <div className="rounded-2xl border border-dashed border-zinc-300 p-5 dark:border-zinc-700" aria-label="Preview">
          <PlanFace plan={{ ...body }} price={shownPrice} />
        </div>
        {plan && <p className="text-xs text-zinc-500">A new price applies to subscriptions added from now on.</p>}
        <ErrorBox error={m.error ? errorMessage(m.error) : null} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Close</Button>
          <Button disabled={!valid || m.isPending} onClick={() => m.mutate()}>{m.isPending ? "Saving…" : "Save plan"}</Button>
        </div>
      </div>
    </Dialog>
  );
}
