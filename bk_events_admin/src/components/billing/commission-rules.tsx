"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Button, Card, Dialog, Empty, ErrorBox, Input, Label, Loading, Select, StatusBadge, Table, Td } from "@/components/ui";
import { errorMessage, get, post, type Money, type Page } from "@/lib/api";
import { flattenCategories, useCategories } from "@/lib/catalog";
import { dateTime, fromIstInput, humanize } from "@/lib/format";

type Scope = "PLATFORM" | "CATEGORY" | "PLAN" | "VENDOR";
type Rule = { id: string; scope: Scope; scope_id: string | null; scope_name: string | null; rate_bps: number; min: Money | null; max: Money | null; valid_from: string; valid_to: string | null; active: boolean };

const ORDER: Scope[] = ["VENDOR", "PLAN", "CATEGORY", "PLATFORM"];
const pct = (bps: number) => `${(bps / 100).toFixed(bps % 100 ? 2 : 0)}%`;

/** Commission rates: most specific rule wins; rules are replaced, never edited. */
export function CommissionRules() {
  const [creating, setCreating] = useState(false);
  const [showOld, setShowOld] = useState(false);
  const { data, error, isLoading } = useQuery({ queryKey: ["commission-rules"], queryFn: async () => (await get<{ data: Rule[] }>("/admin/commission-rules")).data });
  const rows = (data ?? []).filter((r) => showOld || r.active || new Date(r.valid_from) > new Date()).sort((a, b) => ORDER.indexOf(a.scope) - ORDER.indexOf(b.scope));

  return (
    <>
      <Card
        title="Commission rates"
        actions={
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showOld} onChange={(e) => setShowOld(e.target.checked)} /> Show ended rules</label>
            <Button onClick={() => setCreating(true)}><Plus className="size-4" aria-hidden /> New rate</Button>
          </div>
        }
      >
        <p className="mb-3 text-sm text-zinc-500">The most specific rate wins: vendor, then subcategory, category, and the platform default of 10%. Bookings keep the rate they were made with.</p>
        <ErrorBox error={error} />
        {isLoading ? (
          <Loading />
        ) : !rows.length ? (
          <Empty text="No rules — every booking uses the category default or 10%" />
        ) : (
          <Table head={["Applies to", "Rate", "Min / max per booking", "From", "Until", "State"]}>
            {rows.map((r) => (
              <tr key={r.id}>
                <Td>
                  <span className="font-medium">{humanize(r.scope)}</span>
                  {r.scope_id && (
                    <div className="text-xs text-zinc-500">
                      {r.scope === "VENDOR" ? <Link href={`/vendors/${r.scope_id}`} className="hover:underline">{r.scope_name ?? r.scope_id}</Link> : (r.scope_name ?? r.scope_id)}
                    </div>
                  )}
                </Td>
                <Td className="font-medium tabular-nums">{pct(r.rate_bps)}</Td>
                <Td className="tabular-nums">{r.min?.formatted ?? "—"} / {r.max?.formatted ?? "—"}</Td>
                <Td className="whitespace-nowrap">{dateTime(r.valid_from)}</Td>
                <Td className="whitespace-nowrap">{r.valid_to ? dateTime(r.valid_to) : "Open"}</Td>
                <Td><StatusBadge status={r.active ? "ACTIVE" : new Date(r.valid_from) > new Date() ? "SCHEDULED" : "EXPIRED"} /></Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <p className="mt-3 text-xs text-zinc-500">A per-vendor override (set on the vendor’s page) beats every rule here.</p>
      {creating && <RuleDialog onClose={() => setCreating(false)} />}
    </>
  );
}

function RuleDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const cats = useCategories();
  const [scope, setScope] = useState<Scope>("CATEGORY");
  const [scopeId, setScopeId] = useState("");
  const [vendorQ, setVendorQ] = useState("");
  const [rate, setRate] = useState("");
  const [min, setMin] = useState("");
  const [max, setMax] = useState("");
  const [from, setFrom] = useState("");

  const vendors = useQuery({
    queryKey: ["vendors", "pick", vendorQ],
    queryFn: () => get<Page<{ id: string; business_name: string; status: string }>>("/admin/vendors", { q: vendorQ.trim(), page_size: 10 }),
    enabled: scope === "VENDOR" && vendorQ.trim().length >= 2,
  });

  const bps = Math.round(Number(rate) * 100);
  const paise = (v: string) => (v ? Math.round(Number(v) * 100) : null);
  const valid = rate !== "" && bps >= 0 && bps <= 3000 && (scope === "PLATFORM" || scopeId) && !(min && max && Number(max) < Number(min));

  const m = useMutation({
    mutationFn: () =>
      post("/admin/commission-rules", {
        scope,
        ...(scope !== "PLATFORM" && { scope_id: scopeId }),
        rate_bps: bps,
        min_minor: paise(min),
        max_minor: paise(max),
        ...(from && { valid_from: fromIstInput(from) }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["commission-rules"] });
      onClose();
    },
  });

  return (
    <Dialog open title="New commission rule" onClose={onClose}>
      <div className="space-y-4 text-sm">
        <Label text="Applies to">
          <Select value={scope} onChange={(e) => (setScope(e.target.value as Scope), setScopeId(""))} options={[{ value: "PLATFORM", label: "Whole platform (fallback)" }, { value: "CATEGORY", label: "A category" }, { value: "VENDOR", label: "A vendor" }]} />
        </Label>
        {scope === "CATEGORY" && (
          <Label text="Category">
            <Select value={scopeId} onChange={(e) => setScopeId(e.target.value)} options={[{ value: "", label: "Choose…" }, ...flattenCategories(cats.data).map((c) => ({ value: c.id, label: `${c.depth ? "— " : ""}${c.label}` }))]} />
          </Label>
        )}
        {scope === "VENDOR" && (
          <div className="space-y-2">
            <Label text="Find vendor"><Input placeholder="Business name, phone or GSTIN" value={vendorQ} onChange={(e) => setVendorQ(e.target.value)} /></Label>
            {vendors.data?.data.length ? (
              <Select value={scopeId} onChange={(e) => setScopeId(e.target.value)} options={[{ value: "", label: "Choose…" }, ...vendors.data.data.map((v) => ({ value: v.id, label: `${v.business_name} (${humanize(v.status)})` }))]} />
            ) : vendorQ.trim().length >= 2 && !vendors.isFetching ? (
              <p className="text-xs text-zinc-500">No vendors found.</p>
            ) : null}
          </div>
        )}
        <div className="grid grid-cols-3 gap-3">
          <Label text="Rate % (0–30)"><Input type="number" min={0} max={30} step={0.01} value={rate} onChange={(e) => setRate(e.target.value)} /></Label>
          <Label text="Min ₹ (optional)"><Input type="number" min={0} value={min} onChange={(e) => setMin(e.target.value)} /></Label>
          <Label text="Max ₹ (optional)"><Input type="number" min={0} value={max} onChange={(e) => setMax(e.target.value)} /></Label>
        </div>
        <Label text="Starts (IST, empty = now)"><Input type="datetime-local" value={from} onChange={(e) => setFrom(e.target.value)} /></Label>
        <p className="text-xs text-zinc-500">Only new bookings use it; existing bookings keep their frozen rate. Any current rule for the same target ends when this one starts.</p>
        <ErrorBox error={m.error ? errorMessage(m.error) : null} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button disabled={!valid || m.isPending} onClick={() => m.mutate()}>{m.isPending ? "Saving…" : "Create rule"}</Button>
        </div>
      </div>
    </Dialog>
  );
}
