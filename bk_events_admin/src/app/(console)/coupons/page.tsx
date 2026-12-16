"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useState } from "react";
import { RequirePerm } from "@/components/require-perm";
import { Button, Card, Dialog, Empty, ErrorBox, Input, Label, Loading, PageHeader, Select, StatusBadge, Table, Td } from "@/components/ui";
import { api, errorMessage, get, post, type Money } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { flattenCategories, useCategories, useCities } from "@/lib/catalog";
import { dateTime, fromIstInput, rupees, toIstInput } from "@/lib/format";

type Scope = { categories?: string[]; cities?: string[]; services?: string[]; first_booking_only?: boolean };
type Coupon = {
  id: string;
  code: string;
  title: string | null;
  title_i18n: Record<string, string>;
  discount_type: "PERCENT" | "FLAT";
  value: number;
  max_discount: Money | null;
  min_order: Money | null;
  starts_at: string;
  ends_at: string;
  per_user_limit: number;
  is_active: boolean;
  used: number;
  usage_limit: number | null;
  funded: Money;
  scope: Scope;
};

export default function CouponsPage() {
  return (
    <RequirePerm perm="content:write">
      <Coupons />
    </RequirePerm>
  );
}

function Coupons() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [editing, setEditing] = useState<Coupon | "new" | null>(null);
  const { data, error, isLoading } = useQuery({ queryKey: ["coupons"], queryFn: async () => (await get<{ data: Coupon[] }>("/admin/coupons")).data });
  const toggle = useMutation({
    mutationFn: (c: Coupon) => post(`/admin/coupons/${c.id}/${c.is_active ? "deactivate" : "activate"}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["coupons"] }),
  });

  const [now] = useState(() => Date.now());
  const status = (c: Coupon) => {
    if (!c.is_active) return "INACTIVE";
    if (new Date(c.ends_at).getTime() < now) return "EXPIRED";
    if (new Date(c.starts_at).getTime() > now) return "SCHEDULED";
    if (c.usage_limit !== null && c.used >= c.usage_limit) return "USED_UP";
    return "ACTIVE";
  };

  return (
    <>
      <PageHeader
        title="Coupons"
        sub="Platform-funded: the vendor is paid the full price and the platform covers the discount. New coupons start inactive until finance activates them."
        actions={<Button onClick={() => setEditing("new")}><Plus className="size-4" aria-hidden /> New coupon</Button>}
      />
      <ErrorBox error={toggle.error ? errorMessage(toggle.error) : null} />
      <Card>
        <ErrorBox error={error} />
        {isLoading ? (
          <Loading />
        ) : !data?.length ? (
          <Empty text="No coupons yet" />
        ) : (
          <Table head={["Code", "Discount", "Valid", "Used", "Platform spend", "Status", ""]}>
            {data.map((c) => (
              <tr key={c.id}>
                <Td>
                  <span className="font-mono font-medium">{c.code}</span>
                  <div className="text-xs text-zinc-500">{c.title}</div>
                </Td>
                <Td>
                  {c.discount_type === "PERCENT" ? `${c.value}%` : rupees(c.value)}
                  <div className="text-xs text-zinc-500">
                    {[c.max_discount && `max ${c.max_discount.formatted}`, c.min_order?.amount_minor ? `min order ${c.min_order.formatted}` : null, c.scope.first_booking_only && "first booking"].filter(Boolean).join(" · ")}
                  </div>
                </Td>
                <Td className="text-xs whitespace-nowrap">{dateTime(c.starts_at)}<br />→ {dateTime(c.ends_at)}</Td>
                <Td className="tabular-nums">{c.used}{c.usage_limit !== null && ` / ${c.usage_limit}`}<div className="text-xs text-zinc-500">{c.per_user_limit}/customer</div></Td>
                <Td className="tabular-nums">{c.funded.formatted}</Td>
                <Td><StatusBadge status={status(c)} /></Td>
                <Td>
                  <div className="flex justify-end gap-1">
                    <Button variant="secondary" className="px-2 py-1 text-xs" onClick={() => setEditing(c)}>Edit</Button>
                    {(c.is_active || can("coupon:fund_approve")) && (
                      <Button variant={c.is_active ? "danger" : "primary"} className="px-2 py-1 text-xs" disabled={toggle.isPending} onClick={() => toggle.mutate(c)}>
                        {c.is_active ? "Deactivate" : "Activate"}
                      </Button>
                    )}
                  </div>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      {editing && <CouponDialog coupon={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function CouponDialog({ coupon, onClose }: { coupon: Coupon | null; onClose: () => void }) {
  const qc = useQueryClient();
  const cats = useCategories();
  const cities = useCities();
  const locked = !!coupon && coupon.used > 0; // terms frozen after first redemption
  const [f, setF] = useState(() => ({
    code: coupon?.code ?? "",
    title_en: coupon?.title_i18n?.en ?? "",
    title_ml: coupon?.title_i18n?.ml ?? "",
    discount_type: coupon?.discount_type ?? ("PERCENT" as "PERCENT" | "FLAT"),
    value: coupon ? String(coupon.discount_type === "PERCENT" ? coupon.value : coupon.value / 100) : "",
    max_discount: coupon?.max_discount ? String(coupon.max_discount.amount_minor / 100) : "",
    min_order: coupon?.min_order?.amount_minor ? String(coupon.min_order.amount_minor / 100) : "",
    starts_at: toIstInput(coupon?.starts_at),
    ends_at: toIstInput(coupon?.ends_at),
    usage_limit: coupon?.usage_limit ? String(coupon.usage_limit) : "",
    per_user_limit: String(coupon?.per_user_limit ?? 1),
    categories: coupon?.scope.categories ?? [],
    cities: coupon?.scope.cities ?? [],
    services: (coupon?.scope.services ?? []).join("\n"),
    first_booking_only: !!coupon?.scope.first_booking_only,
  }));
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((s) => ({ ...s, [k]: v }));
  const toggleIn = (k: "categories" | "cities", id: string) => set(k, f[k].includes(id) ? f[k].filter((x) => x !== id) : [...f[k], id]);
  const paise = (v: string) => Math.round(Number(v) * 100);

  const m = useMutation({
    mutationFn: () => {
      const terms = {
        code: f.code.trim().toUpperCase(),
        discount_type: f.discount_type,
        value: f.discount_type === "PERCENT" ? Math.round(Number(f.value)) : paise(f.value),
        max_discount_minor: f.discount_type === "PERCENT" && f.max_discount ? paise(f.max_discount) : null,
        min_order_minor: f.min_order ? paise(f.min_order) : 0,
        scope: {
          ...(f.categories.length && { categories: f.categories }),
          ...(f.cities.length && { cities: f.cities }),
          ...(f.services.trim() && { services: f.services.split(/[\s,]+/).filter(Boolean) }),
          ...(f.first_booking_only && { first_booking_only: true }),
        },
      };
      const body = {
        ...(!locked && terms),
        title: { en: f.title_en.trim(), ...(f.title_ml.trim() && { ml: f.title_ml.trim() }) },
        starts_at: fromIstInput(f.starts_at),
        ends_at: fromIstInput(f.ends_at),
        usage_limit: f.usage_limit ? Number(f.usage_limit) : null,
        per_user_limit: Number(f.per_user_limit) || 1,
      };
      return coupon ? api("PATCH", `/admin/coupons/${coupon.id}`, { body }) : post("/admin/coupons", body);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["coupons"] });
      onClose();
    },
  });

  const valid = /^[A-Za-z0-9]{4,20}$/.test(f.code.trim()) && f.title_en.trim() && Number(f.value) > 0 && f.starts_at && f.ends_at && f.ends_at > f.starts_at;

  return (
    <Dialog open title={coupon ? `Edit ${coupon.code}` : "New coupon"} onClose={onClose}>
      <div className="space-y-4 text-sm">
        {locked && <p className="rounded-md bg-amber-50 px-3 py-2 text-amber-900 dark:bg-amber-950 dark:text-amber-200">Used {coupon!.used} time(s): code, discount and scope are locked. Create a new coupon to change them.</p>}
        <div className="grid grid-cols-2 gap-3">
          <Label text="Code"><Input value={f.code} disabled={locked} maxLength={20} className="font-mono uppercase" onChange={(e) => set("code", e.target.value)} /></Label>
          <Label text="Total uses (optional)"><Input type="number" min={1} placeholder="Unlimited" value={f.usage_limit} onChange={(e) => set("usage_limit", e.target.value)} /></Label>
          <Label text="Title (English)"><Input value={f.title_en} maxLength={80} onChange={(e) => set("title_en", e.target.value)} /></Label>
          <Label text="Title (Malayalam, optional)"><Input value={f.title_ml} maxLength={80} onChange={(e) => set("title_ml", e.target.value)} /></Label>
          <Label text="Discount type">
            <Select value={f.discount_type} disabled={locked} onChange={(e) => set("discount_type", e.target.value as "PERCENT" | "FLAT")} options={[{ value: "PERCENT", label: "Percent off" }, { value: "FLAT", label: "Flat ₹ off" }]} />
          </Label>
          <Label text={f.discount_type === "PERCENT" ? "Percent (1–100)" : "Amount (₹)"}>
            <Input type="number" min={1} max={f.discount_type === "PERCENT" ? 100 : undefined} step={f.discount_type === "PERCENT" ? 1 : 0.01} disabled={locked} value={f.value} onChange={(e) => set("value", e.target.value)} />
          </Label>
          {f.discount_type === "PERCENT" && (
            <Label text="Max discount (₹, optional)"><Input type="number" min={1} disabled={locked} value={f.max_discount} onChange={(e) => set("max_discount", e.target.value)} /></Label>
          )}
          <Label text="Min order (₹, optional)"><Input type="number" min={0} disabled={locked} value={f.min_order} onChange={(e) => set("min_order", e.target.value)} /></Label>
          <Label text="Starts (IST)"><Input type="datetime-local" value={f.starts_at} onChange={(e) => set("starts_at", e.target.value)} /></Label>
          <Label text="Ends (IST)"><Input type="datetime-local" min={f.starts_at} value={f.ends_at} onChange={(e) => set("ends_at", e.target.value)} /></Label>
          <Label text="Uses per customer"><Input type="number" min={1} max={100} value={f.per_user_limit} onChange={(e) => set("per_user_limit", e.target.value)} /></Label>
        </div>

        <fieldset disabled={locked} className="space-y-3 disabled:opacity-60">
          <legend className="font-medium">Where it applies <span className="font-normal text-zinc-500">(nothing selected = everywhere)</span></legend>
          <label className="flex items-center gap-2"><input type="checkbox" checked={f.first_booking_only} onChange={(e) => set("first_booking_only", e.target.checked)} /> First booking only</label>
          <div>
            <div className="mb-1 text-xs text-zinc-500">Categories (a main category includes its subcategories)</div>
            <div className="grid max-h-36 grid-cols-2 gap-1 overflow-y-auto rounded border border-zinc-200 p-2 dark:border-zinc-700">
              {flattenCategories(cats.data).map((c) => (
                <label key={c.id} className={`flex items-center gap-2 ${c.depth ? "pl-4 text-zinc-600 dark:text-zinc-400" : ""}`}>
                  <input type="checkbox" checked={f.categories.includes(c.id)} onChange={() => toggleIn("categories", c.id)} /> {c.label}
                </label>
              ))}
            </div>
          </div>
          <div>
            <div className="mb-1 text-xs text-zinc-500">Cities</div>
            <div className="grid max-h-28 grid-cols-3 gap-1 overflow-y-auto rounded border border-zinc-200 p-2 dark:border-zinc-700">
              {(cities.data ?? []).map((c) => (
                <label key={c.id} className="flex items-center gap-2"><input type="checkbox" checked={f.cities.includes(c.id)} onChange={() => toggleIn("cities", c.id)} /> {c.name ?? c.slug}</label>
              ))}
            </div>
          </div>
          <Label text="Specific listing IDs (optional, one per line)">
            <textarea rows={2} value={f.services} onChange={(e) => set("services", e.target.value)} className="w-full rounded-md border border-zinc-300 bg-white px-3 py-2 font-mono text-xs dark:border-zinc-700 dark:bg-zinc-900" />
          </Label>
        </fieldset>

        <ErrorBox error={m.error ? errorMessage(m.error) : null} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button disabled={!valid || m.isPending} onClick={() => m.mutate()}>{m.isPending ? "Saving…" : coupon ? "Save" : "Create (inactive)"}</Button>
        </div>
      </div>
    </Dialog>
  );
}
