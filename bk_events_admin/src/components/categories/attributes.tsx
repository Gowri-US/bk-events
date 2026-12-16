"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, X } from "lucide-react";
import { useState } from "react";
import { Button, cx, Dialog, Empty, ErrorBox, Input, Label, Loading, Select, StatusBadge, Table, Td } from "@/components/ui";
import { api, errorMessage, get, post } from "@/lib/api";
import { humanize } from "@/lib/format";
import { ATTR_TARGETS, ATTR_TYPES, type Attribute, type Category } from "./types";

const TARGET_HELP: Record<string, string> = { SERVICE: "on the listing", PACKAGE: "on each package", RESOURCE: "on each hall/team/vehicle" };

/** Category-specific fields vendors fill in. Parent attributes are inherited (read-only here). Deleting = deprecating, so old data stays valid. */
export function Attributes({ category }: { category: Category }) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState<Attribute | "new" | null>(null);
  const { data, error, isLoading } = useQuery({ queryKey: ["admin-attributes", category.id], queryFn: async () => (await get<{ data: Attribute[] }>(`/admin/categories/${category.id}/attributes`)).data });
  const deprecate = useMutation({
    mutationFn: (a: Attribute) => post(`/admin/categories/${category.id}/attributes/${a.id}/deprecate`, { deprecated: !a.is_deprecated }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin-attributes", category.id] }),
  });

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-zinc-500">Fields vendors fill in for this category; filterable ones become search filters.</p>
        <Button onClick={() => setEditing("new")}><Plus className="size-4" aria-hidden /> Add field</Button>
      </div>
      <ErrorBox error={error ?? (deprecate.error ? errorMessage(deprecate.error) : null)} />
      {isLoading ? (
        <Loading />
      ) : !data?.length ? (
        <Empty text="No fields yet" />
      ) : (
        <Table head={["Field", "Type", "Where", "Flags", ""]}>
          {data.map((a) => {
            const inherited = a.category_id !== category.id;
            return (
              <tr key={a.id} className={cx(a.is_deprecated && "opacity-50")}>
                <Td>
                  {a.label.en}{a.unit && <span className="text-zinc-500"> ({a.unit})</span>}
                  <div className="font-mono text-xs text-zinc-500">{a.key}{a.group_name && ` · ${a.group_name}`}</div>
                </Td>
                <Td>
                  {humanize(a.data_type)}
                  {a.options?.length ? <div className="max-w-48 truncate text-xs text-zinc-500">{a.options.map((o) => o.label.en).join(", ")}</div> : null}
                </Td>
                <Td className="text-xs">{humanize(a.applies_to)}{inherited && <div className="text-zinc-500">from parent</div>}</Td>
                <Td className="text-xs">
                  {[a.is_required && "required", a.is_filterable && "filter", a.show_on_card && "on card"].filter(Boolean).join(" · ") || "—"}
                  {a.is_deprecated && <div className="mt-1"><StatusBadge status="DEPRECATED" /></div>}
                </Td>
                <Td>
                  {!inherited && (
                    <div className="flex justify-end gap-1">
                      <Button variant="secondary" className="px-2 py-1 text-xs" onClick={() => setEditing(a)}>Edit</Button>
                      <Button variant="ghost" className="px-2 py-1 text-xs" disabled={deprecate.isPending} onClick={() => deprecate.mutate(a)}>{a.is_deprecated ? "Restore" : "Deprecate"}</Button>
                    </div>
                  )}
                </Td>
              </tr>
            );
          })}
        </Table>
      )}
      {editing && <AttributeDialog category={category} attr={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

const num = (v: string) => (v.trim() === "" ? undefined : Number(v));

function AttributeDialog({ category, attr, onClose }: { category: Category; attr: Attribute | null; onClose: () => void }) {
  const qc = useQueryClient();
  const v = (attr?.validation ?? {}) as Record<string, unknown>;
  const [f, setF] = useState(() => ({
    key: attr?.key ?? "",
    label_en: attr?.label.en ?? "",
    label_ml: attr?.label.ml ?? "",
    data_type: attr?.data_type ?? "TEXT",
    applies_to: attr?.applies_to ?? "SERVICE",
    unit: attr?.unit ?? "",
    group_name: attr?.group_name ?? "",
    sort: String(attr?.sort ?? 0),
    is_required: attr?.is_required ?? false,
    is_filterable: attr?.is_filterable ?? false,
    show_on_card: attr?.show_on_card ?? false,
    options: (attr?.options ?? []).map((o) => ({ value: o.value, en: o.label.en ?? "", ml: o.label.ml ?? "" })),
    min: v.min != null ? String(v.min) : "",
    max: v.max != null ? String(v.max) : "",
    integer: !!v.integer,
    min_length: v.min_length != null ? String(v.min_length) : "",
    max_length: v.max_length != null ? String(v.max_length) : "",
    pattern: typeof v.pattern === "string" ? v.pattern : "",
    max_items: v.max_items != null ? String(v.max_items) : "",
  }));
  const set = <K extends keyof typeof f>(k: K, val: (typeof f)[K]) => setF((s) => ({ ...s, [k]: val }));
  const t = f.data_type;
  const hasOptions = t === "SELECT" || t === "MULTISELECT";
  const numeric = t === "NUMBER" || t === "RANGE";
  const textual = t === "TEXT" || t === "URL";

  const validation = () => {
    const out: Record<string, unknown> = {};
    if (numeric) Object.assign(out, { min: num(f.min), max: num(f.max), integer: f.integer || undefined });
    if (textual) Object.assign(out, { min_length: num(f.min_length), max_length: num(f.max_length), pattern: f.pattern.trim() || undefined });
    if (t === "MULTISELECT") out.max_items = num(f.max_items);
    const clean = Object.fromEntries(Object.entries(out).filter(([, x]) => x !== undefined));
    return Object.keys(clean).length ? clean : null;
  };

  const m = useMutation({
    mutationFn: () => {
      const body = {
        label: { en: f.label_en.trim(), ...(f.label_ml.trim() && { ml: f.label_ml.trim() }) },
        unit: f.unit.trim() || null,
        options: hasOptions ? f.options.map((o) => ({ value: o.value, label: { en: o.en.trim(), ...(o.ml.trim() && { ml: o.ml.trim() }) } })) : null,
        is_required: f.is_required,
        is_filterable: f.is_filterable,
        show_on_card: f.show_on_card,
        validation: validation(),
        group_name: f.group_name.trim() || null,
        sort: Number(f.sort) || 0,
      };
      return attr
        ? api("PATCH", `/admin/categories/${category.id}/attributes/${attr.id}`, { body })
        : post(`/admin/categories/${category.id}/attributes`, { ...body, key: f.key, data_type: f.data_type, applies_to: f.applies_to });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-attributes", category.id] });
      qc.invalidateQueries({ queryKey: ["admin-categories"] });
      onClose();
    },
  });

  const KEY = /^[a-z][a-z0-9_]{1,49}$/;
  const optionsOk = !hasOptions || (f.options.length > 0 && f.options.every((o) => KEY.test(o.value) && o.en.trim()) && new Set(f.options.map((o) => o.value)).size === f.options.length);
  const valid = KEY.test(f.key) && f.label_en.trim() && optionsOk;

  return (
    <Dialog open title={attr ? `Edit field · ${attr.key}` : `New field for ${category.name.en}`} onClose={onClose}>
      <div className="space-y-4 text-sm">
        <div className="grid grid-cols-2 gap-3">
          <Label text="Key (snake_case, permanent)"><Input value={f.key} disabled={!!attr} className="font-mono" maxLength={50} onChange={(e) => set("key", e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ""))} /></Label>
          <Label text="Group (optional)"><Input value={f.group_name} maxLength={40} placeholder="e.g. Facilities" onChange={(e) => set("group_name", e.target.value)} /></Label>
          <Label text="Label (English)"><Input value={f.label_en} maxLength={80} onChange={(e) => set("label_en", e.target.value)} /></Label>
          <Label text="Label (Malayalam)"><Input value={f.label_ml} maxLength={80} onChange={(e) => set("label_ml", e.target.value)} /></Label>
          <Label text="Type (permanent)"><Select value={f.data_type} disabled={!!attr} onChange={(e) => set("data_type", e.target.value)} options={ATTR_TYPES} /></Label>
          <Label text="Filled in (permanent)">
            <Select value={f.applies_to} disabled={!!attr} onChange={(e) => set("applies_to", e.target.value)} options={ATTR_TARGETS.map((x) => ({ value: x, label: `${humanize(x)} — ${TARGET_HELP[x]}` }))} />
          </Label>
          {(numeric || t === "TEXT") && <Label text="Unit (optional)"><Input value={f.unit} maxLength={20} placeholder="sq ft, km, seats" onChange={(e) => set("unit", e.target.value)} /></Label>}
          <Label text="Sort order"><Input type="number" min={0} value={f.sort} onChange={(e) => set("sort", e.target.value)} /></Label>
        </div>

        <div className="flex flex-wrap gap-4">
          <label className="flex items-center gap-2"><input type="checkbox" checked={f.is_required} onChange={(e) => set("is_required", e.target.checked)} /> Required to publish</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={f.is_filterable} onChange={(e) => set("is_filterable", e.target.checked)} /> Search filter</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={f.show_on_card} onChange={(e) => set("show_on_card", e.target.checked)} /> Show on listing card</label>
        </div>

        {hasOptions && (
          <div className="space-y-2">
            <div className="font-medium">Options</div>
            {f.options.map((o, i) => (
              <div key={i} className="flex gap-2">
                <Input placeholder="value_key" className="w-36 font-mono" value={o.value} onChange={(e) => set("options", f.options.map((x, j) => (j === i ? { ...x, value: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "") } : x)))} />
                <Input placeholder="English" value={o.en} onChange={(e) => set("options", f.options.map((x, j) => (j === i ? { ...x, en: e.target.value } : x)))} />
                <Input placeholder="Malayalam" value={o.ml} onChange={(e) => set("options", f.options.map((x, j) => (j === i ? { ...x, ml: e.target.value } : x)))} />
                <Button variant="ghost" aria-label="Remove option" onClick={() => set("options", f.options.filter((_, j) => j !== i))}><X className="size-4" /></Button>
              </div>
            ))}
            <Button variant="secondary" onClick={() => set("options", [...f.options, { value: "", en: "", ml: "" }])}><Plus className="size-4" /> Add option</Button>
            {!optionsOk && f.options.length > 0 && <p className="text-xs text-red-600">Each option needs a unique snake_case value and an English label.</p>}
          </div>
        )}

        {(numeric || textual || t === "MULTISELECT") && (
          <div className="grid grid-cols-3 gap-3">
            {numeric && (
              <>
                <Label text="Min"><Input type="number" value={f.min} onChange={(e) => set("min", e.target.value)} /></Label>
                <Label text="Max"><Input type="number" value={f.max} onChange={(e) => set("max", e.target.value)} /></Label>
                <label className="flex items-end gap-2 pb-2"><input type="checkbox" checked={f.integer} onChange={(e) => set("integer", e.target.checked)} /> Whole numbers</label>
              </>
            )}
            {textual && (
              <>
                <Label text="Min length"><Input type="number" min={0} value={f.min_length} onChange={(e) => set("min_length", e.target.value)} /></Label>
                <Label text="Max length"><Input type="number" min={1} value={f.max_length} onChange={(e) => set("max_length", e.target.value)} /></Label>
                <Label text="Pattern (regex)"><Input className="font-mono" value={f.pattern} onChange={(e) => set("pattern", e.target.value)} /></Label>
              </>
            )}
            {t === "MULTISELECT" && <Label text="Max choices"><Input type="number" min={1} value={f.max_items} onChange={(e) => set("max_items", e.target.value)} /></Label>}
          </div>
        )}

        {attr && <p className="text-xs text-zinc-500">Tightening rules doesn&apos;t touch saved listings; vendors see the new rules next time they edit.</p>}
        <ErrorBox error={m.error ? errorMessage(m.error) : null} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button disabled={!valid || m.isPending} onClick={() => m.mutate()}>{m.isPending ? "Saving…" : attr ? "Save" : "Add field"}</Button>
        </div>
      </div>
    </Dialog>
  );
}
