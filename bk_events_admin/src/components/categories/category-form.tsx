"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button, ErrorBox, Input, Label, Select, Textarea } from "@/components/ui";
import { api, errorMessage, post } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { humanize } from "@/lib/format";
import { BOOKING_MODELS, DOC_TYPES, MODEL_HELP, PRICE_MODELS, type Category } from "./types";

const slugify = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);

/** Create or edit a category. Booking model is locked once live services use it (and needs category:booking_model to change). */
export function CategoryForm({ category, parent, onSaved, onCancel }: { category: Category | null; parent: Category | null; onSaved: (id: string) => void; onCancel?: () => void }) {
  const qc = useQueryClient();
  const { can } = useAuth();
  const [f, setF] = useState(() => ({
    name_en: category?.name.en ?? "",
    name_ml: category?.name.ml ?? "",
    slug: category?.slug ?? "",
    desc_en: category?.description?.en ?? "",
    desc_ml: category?.description?.ml ?? "",
    icon_url: category?.icon_url ?? "",
    image_url: category?.image_url ?? "",
    booking_model: category?.booking_model ?? parent?.booking_model ?? "SLOT",
    allowed_price_models: category?.allowed_price_models ?? parent?.allowed_price_models ?? ["FLAT"],
    commission: category?.default_commission_bps != null ? String(category.default_commission_bps / 100) : "",
    sac_code: category?.sac_code ?? "",
    gst: category?.gst_rate_bps != null ? String(category.gst_rate_bps / 100) : "18",
    instant_book_allowed: category?.instant_book_allowed ?? false,
    required_doc_types: category?.required_doc_types ?? [],
    sort: String(category?.sort ?? 0),
    is_active: category?.is_active ?? true,
  }));
  const [slugTouched, setSlugTouched] = useState(!!category);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((s) => ({ ...s, [k]: v }));
  const toggle = (k: "allowed_price_models" | "required_doc_types", v: string) => set(k, f[k].includes(v) ? f[k].filter((x) => x !== v) : [...f[k], v]);

  const modelLocked = !!category && (category.counts.services > 0 || !can("category:booking_model"));
  const i18n = (en: string, ml: string) => (en.trim() ? { en: en.trim(), ...(ml.trim() && { ml: ml.trim() }) } : null);

  const m = useMutation({
    mutationFn: async () => {
      const body = {
        ...(!category && { parent_id: parent?.id ?? null }),
        slug: f.slug,
        name: i18n(f.name_en, f.name_ml),
        description: i18n(f.desc_en, f.desc_ml),
        icon_url: f.icon_url.trim() || null,
        image_url: f.image_url.trim() || null,
        ...(!(category && modelLocked) && { booking_model: f.booking_model }),
        allowed_price_models: f.allowed_price_models,
        ...(f.commission !== "" && { default_commission_bps: Math.round(Number(f.commission) * 100) }),
        sac_code: f.sac_code.trim() || null,
        gst_rate_bps: Math.round(Number(f.gst) * 100),
        instant_book_allowed: f.instant_book_allowed,
        required_doc_types: f.required_doc_types,
        sort: Number(f.sort) || 0,
        is_active: f.is_active,
      };
      return category ? api<{ id: string }>("PATCH", `/admin/categories/${category.id}`, { body }) : post<{ id: string }>("/admin/categories", body);
    },
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["admin-categories"] });
      qc.invalidateQueries({ queryKey: ["catalog"] });
      onSaved(r?.id ?? category!.id);
    },
  });

  const valid =
    f.name_en.trim() &&
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(f.slug) &&
    f.allowed_price_models.length > 0 &&
    (f.commission === "" || (Number(f.commission) >= 0 && Number(f.commission) <= 30)) &&
    Number(f.gst) >= 0 && Number(f.gst) <= 28 &&
    (!f.sac_code || /^\d{4,8}$/.test(f.sac_code));

  return (
    <div className="space-y-5 text-sm">
      {parent && !category && <p className="text-zinc-500">Subcategory of <b>{parent.name.en}</b>. It inherits the parent&apos;s attributes.</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Label text="Name (English)">
          <Input value={f.name_en} maxLength={80} onChange={(e) => (set("name_en", e.target.value), !slugTouched && set("slug", slugify(e.target.value)))} />
        </Label>
        <Label text="Name (Malayalam)"><Input value={f.name_ml} maxLength={80} onChange={(e) => set("name_ml", e.target.value)} /></Label>
        <Label text="Slug (URL)"><Input value={f.slug} className="font-mono" maxLength={80} onChange={(e) => (setSlugTouched(true), set("slug", e.target.value.toLowerCase()))} /></Label>
        <Label text="Sort order"><Input type="number" min={0} value={f.sort} onChange={(e) => set("sort", e.target.value)} /></Label>
        <Label text="Description (English)"><Textarea rows={2} maxLength={1000} value={f.desc_en} onChange={(e) => set("desc_en", e.target.value)} /></Label>
        <Label text="Description (Malayalam)"><Textarea rows={2} maxLength={1000} value={f.desc_ml} onChange={(e) => set("desc_ml", e.target.value)} /></Label>
        <Label text="Icon URL (https)"><Input value={f.icon_url} onChange={(e) => set("icon_url", e.target.value)} /></Label>
        <Label text="Image URL (https)"><Input value={f.image_url} onChange={(e) => set("image_url", e.target.value)} /></Label>
      </div>

      <div className="space-y-2 rounded-md border border-zinc-200 p-3 dark:border-zinc-800">
        <Label text="Booking model (how availability works)">
          <Select value={f.booking_model} disabled={modelLocked} onChange={(e) => set("booking_model", e.target.value)} options={BOOKING_MODELS.map((b) => ({ value: b, label: `${humanize(b)} — ${MODEL_HELP[b]}` }))} />
        </Label>
        {category && modelLocked && (
          <p className="text-xs text-zinc-500">{category.counts.services > 0 ? `Locked: ${category.counts.services} live listing(s) use this category.` : "Changing it needs the booking-model permission."}</p>
        )}
        <fieldset>
          <legend className="mb-1 font-medium">Price models vendors may use</legend>
          <div className="flex flex-wrap gap-3">
            {PRICE_MODELS.map((p) => (
              <label key={p} className="flex items-center gap-1"><input type="checkbox" checked={f.allowed_price_models.includes(p)} onChange={() => toggle("allowed_price_models", p)} /> {humanize(p)}</label>
            ))}
          </div>
        </fieldset>
        <label className="flex items-center gap-2"><input type="checkbox" checked={f.instant_book_allowed} onChange={(e) => set("instant_book_allowed", e.target.checked)} /> Vendors may offer instant booking</label>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Label text="Default commission % (empty = platform)"><Input type="number" min={0} max={30} step={0.01} value={f.commission} onChange={(e) => set("commission", e.target.value)} /></Label>
        <Label text="SAC code"><Input value={f.sac_code} maxLength={8} className="font-mono" onChange={(e) => set("sac_code", e.target.value.replace(/\D/g, ""))} /></Label>
        <Label text="GST rate %"><Input type="number" min={0} max={28} step={0.01} value={f.gst} onChange={(e) => set("gst", e.target.value)} /></Label>
      </div>

      <fieldset>
        <legend className="mb-1 font-medium">KYC documents vendors must upload</legend>
        <div className="flex flex-wrap gap-3">
          {DOC_TYPES.map((d) => (
            <label key={d} className="flex items-center gap-1"><input type="checkbox" checked={f.required_doc_types.includes(d)} onChange={() => toggle("required_doc_types", d)} /> {humanize(d)}</label>
          ))}
        </div>
      </fieldset>

      <label className="flex items-center gap-2"><input type="checkbox" checked={f.is_active} onChange={(e) => set("is_active", e.target.checked)} /> Active (visible to customers and vendors)</label>

      <ErrorBox error={m.error ? errorMessage(m.error) : null} />
      <div className="flex justify-end gap-2">
        {m.isSuccess && category && <span className="self-center text-xs text-emerald-700 dark:text-emerald-400">Saved</span>}
        {onCancel && <Button variant="secondary" onClick={onCancel}>Cancel</Button>}
        <Button disabled={!valid || m.isPending} onClick={() => m.mutate()}>{m.isPending ? "Saving…" : category ? "Save changes" : "Create category"}</Button>
      </div>
    </div>
  );
}
