"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, X } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { PhotoPicker, type Photo } from "@/components/listings/photo-picker";
import { RequirePerm } from "@/components/require-perm";
import { Button, Card, Empty, ErrorBox, Input, Label, Loading, PageHeader, Select, Textarea } from "@/components/ui";
import { errorMessage, get, post, type FieldIssue } from "@/lib/api";
import { useAcceptedVendors, vendorOptions } from "@/lib/billing";
import { useCities } from "@/lib/catalog";
import { humanize } from "@/lib/format";

type Options = {
  city_id: string | null;
  lat: number | null;
  lng: number | null;
  categories: { id: string; name: string | null; booking_model: string; price_models: string[]; resource_type: string | null; counts_units: boolean }[];
  policies: { id: string; name: string }[];
  resources: { id: string; name: string; resource_type: string }[];
};
type Attr = { key: string; label: string; data_type: string; applies_to: string; unit: string | null; options: { value: string; label: string }[] | null; is_required: boolean };
type Values = Record<string, unknown>;

const PRICE: Record<string, string> = { FLAT: "One fixed price", PER_PERSON: "Per person", PER_HOUR: "Per hour", PER_DAY: "Per day", PER_KM: "Per km", PER_NIGHT: "Per night" };
const RESOURCE: Record<string, string> = { HALL: "hall", TEAM: "team", VEHICLE: "vehicle", KITCHEN: "kitchen", ROOM_TYPE: "room type" };
const UNITS: Record<string, string> = { KITCHEN: "Plates you can serve per day", ROOM_TYPE: "Number of rooms" };

export default function NewListingPage() {
  return (
    <RequirePerm perm="service:moderate">
      <Suspense fallback={<Loading />}>
        <Chooser />
      </Suspense>
    </RequirePerm>
  );
}

function Chooser() {
  const params = useSearchParams();
  const router = useRouter();
  const vendorId = params.get("vendor") ?? "";
  const vendors = useAcceptedVendors();
  const options = useQuery({ queryKey: ["listing-options", vendorId], queryFn: () => get<Options>(`/admin/vendors/${vendorId}/listing-options`), enabled: !!vendorId });
  return (
    <>
      <PageHeader title="Add product" sub="The product belongs to the vendor you choose and shows in their app too." />
      <div className="max-w-3xl space-y-5">
        <Card>
          <Label text="Vendor">
            <Select value={vendorId} onChange={(e) => router.replace(`/services/new?vendor=${e.target.value}`)} options={vendorOptions(vendors.data, "Choose a vendor")} />
          </Label>
        </Card>
        <ErrorBox error={options.error} />
        {options.isLoading && <Loading />}
        {options.data && (options.data.categories.length ? <Form key={vendorId} vendorId={vendorId} options={options.data} /> : <Card><Empty text="This vendor has no approved category yet. Approve one on the vendor’s page first." /></Card>)}
      </div>
    </>
  );
}

function Form({ vendorId, options }: { vendorId: string; options: Options }) {
  const router = useRouter();
  const qc = useQueryClient();
  const cities = useCities();
  const [categoryId, setCategoryId] = useState(options.categories[0].id);
  const category = options.categories.find((c) => c.id === categoryId)!;
  const [f, setF] = useState({
    title: "", description: "", city: options.city_id ?? "", pin: options.lat !== null && options.lng !== null ? `${options.lat}, ${options.lng}` : "",
    min: "", max: "", packageName: "Standard", priceModel: "", price: "", policy: options.policies[0]?.id ?? "", resource: "", capacity: "",
  });
  const [slots, setSlots] = useState([{ name: "Morning", start_time: "08:00", end_time: "14:00" }, { name: "Evening", start_time: "16:00", end_time: "22:00" }]);
  const [attrs, setAttrs] = useState<{ SERVICE: Values; PACKAGE: Values }>({ SERVICE: {}, PACKAGE: {} });
  const [photos, setPhotos] = useState<Photo[]>([]);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  const schema = useQuery({ queryKey: ["category-schema", categoryId], queryFn: () => get<{ attributes: Attr[] }>(`/categories/${categoryId}/schema`) });
  const fields = (schema.data?.attributes ?? []).filter((a) => a.applies_to === "SERVICE" || a.applies_to === "PACKAGE");
  const priceModel = category.price_models.includes(f.priceModel) ? f.priceModel : category.price_models[0];
  const owned = options.resources.filter((r) => r.resource_type === category.resource_type);
  const creatingResource = !!category.resource_type && !f.resource;
  const point = parsePin(f.pin);

  const problems = [
    f.title.trim().length < 3 && "a name",
    !f.city && "the city",
    !(Number(f.price) >= 1) && "a price",
    f.pin.trim() !== "" && !point && "a valid map location",
    f.min !== "" && f.max !== "" && Number(f.max) < Number(f.min) && "a maximum above the minimum number of guests",
    creatingResource && category.counts_units && !(Number(f.capacity) >= 1) && "the capacity",
    creatingResource && category.resource_type === "HALL" && slots.some((s) => !s.name.trim()) && "a name for every session",
  ].filter((x): x is string => !!x);

  const m = useMutation({
    mutationFn: (publish: boolean) =>
      post<{ id: string; status: string; missing: FieldIssue[] }>(`/admin/vendors/${vendorId}/services`, {
        category_id: categoryId,
        title: { en: f.title.trim() },
        ...(f.description.trim() && { description: { en: f.description.trim() } }),
        city_id: f.city,
        ...(point ?? {}),
        ...(f.min && { min_guests: Number(f.min) }),
        ...(f.max && { max_guests: Number(f.max) }),
        ...(f.policy && { cancellation_policy_id: f.policy }),
        attributes: clean(attrs.SERVICE, fields, "SERVICE"),
        package_name: f.packageName.trim() || "Standard",
        package_attributes: clean(attrs.PACKAGE, fields, "PACKAGE"),
        price_model: priceModel,
        price_minor: Math.round(Number(f.price) * 100),
        media_ids: photos.map((p) => p.media_id),
        ...(f.resource && category.resource_type && { resource_id: f.resource }),
        ...(creatingResource && category.counts_units && { capacity: Number(f.capacity) }),
        ...(creatingResource && category.resource_type === "HALL" && { slots }),
        publish,
      }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["services"] });
      qc.invalidateQueries({ queryKey: ["billing"] });
      // A draft opens on its page, which lists what is missing and can publish it.
      router.replace(r.status === "PUBLISHED" ? `/services?vendor=${vendorId}` : `/services/${r.id}`);
    },
  });

  const attrField = (a: Attr) => {
    const target = a.applies_to as "SERVICE" | "PACKAGE";
    return <AttrField key={`${categoryId}:${target}:${a.key}`} attr={a} value={attrs[target][a.key]} onChange={(v) => setAttrs({ ...attrs, [target]: { ...attrs[target], [a.key]: v } })} />;
  };

  return (
    <>
      <Card title="Product">
        <div className="grid gap-4 sm:grid-cols-2">
          <Label text="Category">
            <Select value={categoryId} onChange={(e) => (setCategoryId(e.target.value), setF({ ...f, resource: "" }), setAttrs({ SERVICE: {}, PACKAGE: {} }))} options={options.categories.map((c) => ({ value: c.id, label: c.name ?? "Category" }))} />
          </Label>
          <Label text="Name"><Input value={f.title} maxLength={150} onChange={set("title")} /></Label>
          <div className="sm:col-span-2"><Label text="Description"><Textarea rows={4} value={f.description} maxLength={5000} onChange={set("description")} /></Label></div>
          <Label text="City"><Select value={f.city} onChange={set("city")} options={[{ value: "", label: "Choose a city" }, ...(cities.data ?? []).map((c) => ({ value: c.id, label: c.name ?? c.slug }))]} /></Label>
          <Label text="Map location (latitude, longitude)"><Input value={f.pin} placeholder="9.9312, 76.2673" onChange={set("pin")} /></Label>
          <p className="text-xs text-zinc-500 sm:col-span-2">In Google Maps, right-click the place and click the numbers to copy them, then paste them here.</p>
          <Label text="Minimum guests (optional)"><Input type="number" min={1} value={f.min} onChange={set("min")} /></Label>
          <Label text="Maximum guests (optional)"><Input type="number" min={1} value={f.max} onChange={set("max")} /></Label>
          {fields.filter((a) => a.applies_to === "SERVICE").map(attrField)}
        </div>
      </Card>

      <Card title="Price">
        <div className="grid gap-4 sm:grid-cols-3">
          <Label text="Package name"><Input value={f.packageName} maxLength={120} onChange={set("packageName")} /></Label>
          <Label text="Charged"><Select value={priceModel} onChange={set("priceModel")} options={category.price_models.map((p) => ({ value: p, label: PRICE[p] ?? humanize(p) }))} /></Label>
          <Label text="Price in ₹"><Input type="number" min={1} value={f.price} onChange={set("price")} /></Label>
          {fields.filter((a) => a.applies_to === "PACKAGE").map(attrField)}
          <div className="sm:col-span-3"><Label text="Cancellation policy"><Select value={f.policy} onChange={set("policy")} options={options.policies.map((p) => ({ value: p.id, label: p.name }))} /></Label></div>
        </div>
      </Card>

      {category.resource_type && (
        <Card title={`The ${RESOURCE[category.resource_type] ?? "resource"} customers book`}>
          <div className="space-y-4">
            {owned.length > 0 && (
              <Label text="Use an existing one or make a new one"><Select value={f.resource} onChange={set("resource")} options={[{ value: "", label: "Make a new one for this product" }, ...owned.map((r) => ({ value: r.id, label: r.name }))]} /></Label>
            )}
            {creatingResource && category.counts_units && <Label text={UNITS[category.resource_type] ?? "Capacity per day"}><Input type="number" min={1} value={f.capacity} onChange={set("capacity")} /></Label>}
            {creatingResource && category.resource_type === "HALL" && (
              <div className="space-y-2">
                <p className="text-sm text-zinc-600 dark:text-zinc-400">Sessions customers can book, the same every day. The vendor can change them per day in their app.</p>
                {slots.map((s, i) => {
                  const edit = (patch: Partial<typeof s>) => setSlots(slots.map((x, j) => (j === i ? { ...x, ...patch } : x)));
                  return (
                    <div key={i} className="flex flex-wrap items-center gap-2">
                      <Input aria-label="Session name" className="w-40" value={s.name} maxLength={40} onChange={(e) => edit({ name: e.target.value })} />
                      <Input aria-label="Starts" type="time" className="w-32" value={s.start_time} onChange={(e) => edit({ start_time: e.target.value })} />
                      <span>to</span>
                      <Input aria-label="Ends" type="time" className="w-32" value={s.end_time} onChange={(e) => edit({ end_time: e.target.value })} />
                      {slots.length > 1 && <button aria-label={`Remove ${s.name}`} className="p-1 text-zinc-500 hover:text-red-600" onClick={() => setSlots(slots.filter((_, j) => j !== i))}><X className="size-4" aria-hidden /></button>}
                    </div>
                  );
                })}
                {slots.length < 6 && <Button variant="ghost" onClick={() => setSlots([...slots, { name: "", start_time: "10:00", end_time: "14:00" }])}><Plus className="size-4" aria-hidden /> Add session</Button>}
              </div>
            )}
          </div>
        </Card>
      )}

      <Card title="Photos">
        <p className="mb-3 text-sm text-zinc-500">At least 3 to publish. The first one is the cover.</p>
        <PhotoPicker photos={photos} onChange={setPhotos} />
      </Card>

      <ErrorBox error={m.error ? errorMessage(m.error) : null} />
      {problems.length > 0 && <p className="text-sm text-zinc-500">To save, add {problems.join(", ")}.</p>}
      <div className="flex gap-2">
        <Button disabled={problems.length > 0 || m.isPending} onClick={() => m.mutate(true)}>{m.isPending ? "Saving…" : "Save and publish"}</Button>
        <Button variant="secondary" disabled={problems.length > 0 || m.isPending} onClick={() => m.mutate(false)}>Save as draft</Button>
      </div>
    </>
  );
}

/** One category-defined detail, by its data type (categories are data, never hardcoded here). */
function AttrField({ attr: a, value, onChange }: { attr: Attr; value: unknown; onChange: (v: unknown) => void }) {
  const text = `${a.label}${a.unit ? ` (${a.unit})` : ""}${a.is_required ? "" : " (optional)"}`;
  const str = (value as string | undefined) ?? "";
  if (a.data_type === "BOOLEAN") return <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} /> {a.label}</label>;
  if (a.data_type === "SELECT") return <Label text={text}><Select value={str} onChange={(e) => onChange(e.target.value)} options={[{ value: "", label: "Choose" }, ...(a.options ?? [])]} /></Label>;
  if (a.data_type === "MULTISELECT") {
    const list = (value as string[] | undefined) ?? [];
    return (
      <fieldset className="text-sm sm:col-span-2">
        <legend className="mb-1 font-medium text-zinc-700 dark:text-zinc-300">{text}</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1.5">
          {(a.options ?? []).map((o) => <label key={o.value} className="flex items-center gap-1.5"><input type="checkbox" checked={list.includes(o.value)} onChange={(e) => onChange(e.target.checked ? [...list, o.value] : list.filter((x) => x !== o.value))} /> {o.label}</label>)}
        </div>
      </fieldset>
    );
  }
  if (a.data_type === "RANGE") {
    const r = (value as { min?: string; max?: string } | undefined) ?? {};
    return (
      <Label text={text}>
        <span className="flex items-center gap-2">
          <Input type="number" aria-label={`${a.label} from`} value={r.min ?? ""} onChange={(e) => onChange({ ...r, min: e.target.value })} /> to
          <Input type="number" aria-label={`${a.label} to`} value={r.max ?? ""} onChange={(e) => onChange({ ...r, max: e.target.value })} />
        </span>
      </Label>
    );
  }
  const type = { NUMBER: "number", TIME: "time", DATE: "date", URL: "url" }[a.data_type] ?? "text";
  return <Label text={text}><Input type={type} value={str} onChange={(e) => onChange(e.target.value)} /></Label>;
}

/** Form strings → the types the category schema expects; empty answers are left out. */
function clean(values: Values, fields: Attr[], target: string): Values {
  const out: Values = {};
  for (const a of fields.filter((x) => x.applies_to === target)) {
    const v = values[a.key];
    if (v === undefined || v === "" || (Array.isArray(v) && !v.length)) continue;
    if (a.data_type === "NUMBER") out[a.key] = Number(v);
    else if (a.data_type === "RANGE") {
      const r = v as { min?: string; max?: string };
      if (r.min && r.max) out[a.key] = { min: Number(r.min), max: Number(r.max) };
    } else out[a.key] = v;
  }
  return out;
}

function parsePin(v: string): { lat: number; lng: number } | null {
  const m = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(v);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}
