"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, ImagePlus, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { RequirePerm } from "@/components/require-perm";
import { Button, Card, Dialog, Empty, ErrorBox, Input, Label, Loading, PageHeader, Select, StatusBadge } from "@/components/ui";
import { api, errorMessage, get, patch, post, uploadImage } from "@/lib/api";
import { useCities } from "@/lib/catalog";
import { dateTime, fromIstInput, toIstInput } from "@/lib/format";

type Banner = {
  id: string;
  image_url: string | null;
  title: string | null;
  deep_link: string | null;
  city_id: string | null;
  city_name: string | null;
  starts_at: string;
  ends_at: string | null;
  sort: number;
  is_active: boolean;
  live: boolean;
  ended: boolean;
};

export default function BannersPage() {
  return (
    <RequirePerm perm="content:write">
      <Banners />
    </RequirePerm>
  );
}

/** Promo banners shown as the carousel on the customer app's home screen, in this order. */
function Banners() {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ["banners"], queryFn: () => get<{ items: Banner[] }>("/admin/banners") });
  const [editing, setEditing] = useState<Banner | "new" | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["banners"] });
  const reorder = useMutation({ mutationFn: (ids: string[]) => post("/admin/banners/reorder", { ids }), onSuccess: refresh });
  const toggle = useMutation({ mutationFn: (b: Banner) => patch(`/admin/banners/${b.id}`, { is_active: !b.is_active }), onSuccess: refresh });
  const remove = useMutation({ mutationFn: (id: string) => api("DELETE", `/admin/banners/${id}`), onSuccess: refresh });
  const items = list.data?.items ?? [];

  const move = (i: number, d: -1 | 1) => {
    const ids = items.map((b) => b.id);
    [ids[i], ids[i + d]] = [ids[i + d]!, ids[i]!];
    reorder.mutate(ids);
  };

  return (
    <>
      <PageHeader
        title="Banners"
        sub="Promo banners in the customer app's home carousel, shown top to bottom. Pull down on Home in the app to see a change."
        actions={
          <Button onClick={() => setEditing("new")}>
            <Plus className="size-4" aria-hidden /> Add banner
          </Button>
        }
      />
      {list.isLoading ? (
        <Loading />
      ) : list.error ? (
        <ErrorBox error={list.error} />
      ) : items.length === 0 ? (
        <Card>
          <Empty text="No banners yet. Add one with an image and an optional link." />
        </Card>
      ) : (
        <ol className="grid gap-3">
          {items.map((b, i) => (
            <li key={b.id} className="flex flex-col gap-4 rounded-2xl border border-zinc-200 bg-white p-3 shadow-sm sm:flex-row sm:items-center dark:border-zinc-800 dark:bg-zinc-900">
              <div className="aspect-[16/7] w-full shrink-0 overflow-hidden rounded-xl bg-zinc-100 sm:w-64 dark:bg-zinc-800">
                {b.image_url && (
                  // eslint-disable-next-line @next/next/no-img-element -- storage-hosted image
                  <img src={b.image_url} alt={b.title ?? ""} className="size-full object-cover" loading="lazy" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{b.title || `Banner ${i + 1}`}</span>
                  <StatusBadge status={b.live ? "ACTIVE" : !b.is_active ? "INACTIVE" : b.ended ? "REJECTED" : "SCHEDULED"} label={b.live ? "Live" : !b.is_active ? "Disabled" : b.ended ? "Ended" : "Scheduled"} />
                </div>
                <p className="mt-1 truncate text-sm text-zinc-500">{b.city_name ?? "All areas"}, {b.deep_link ? `opens ${b.deep_link}` : "no link"}</p>
                <p className="text-xs text-zinc-500">
                  From {dateTime(b.starts_at)}
                  {b.ends_at ? ` to ${dateTime(b.ends_at)}` : ", no end date"}
                </p>
                {b.is_active && b.ended && <p className="mt-1 text-xs text-red-600">Not shown in the app: the end date has passed. Edit it and choose a later date, or clear it.</p>}
              </div>
              <div className="flex flex-wrap items-center gap-1">
                <Button variant="ghost" aria-label="Move up" disabled={i === 0 || reorder.isPending} onClick={() => move(i, -1)}>
                  <ArrowUp className="size-4" aria-hidden />
                </Button>
                <Button variant="ghost" aria-label="Move down" disabled={i === items.length - 1 || reorder.isPending} onClick={() => move(i, 1)}>
                  <ArrowDown className="size-4" aria-hidden />
                </Button>
                <label className="mx-2 inline-flex cursor-pointer items-center gap-2 text-sm">
                  <input type="checkbox" className="size-4 accent-indigo-700" checked={b.is_active} disabled={toggle.isPending} onChange={() => toggle.mutate(b)} />
                  Enabled
                </label>
                <Button variant="secondary" onClick={() => setEditing(b)}>
                  <Pencil className="size-4" aria-hidden /> Edit
                </Button>
                <Button
                  variant="ghost"
                  aria-label="Delete banner"
                  className="text-red-600"
                  disabled={remove.isPending}
                  onClick={() => window.confirm("Delete this banner? It disappears from the app.") && remove.mutate(b.id)}
                >
                  <Trash2 className="size-4" aria-hidden />
                </Button>
              </div>
            </li>
          ))}
        </ol>
      )}
      {(reorder.error || toggle.error || remove.error) && <p className="mt-3 text-sm text-red-600">{errorMessage(reorder.error ?? toggle.error ?? remove.error)}</p>}
      {editing && <BannerDialog banner={editing === "new" ? null : editing} onClose={() => setEditing(null)} onDone={() => (setEditing(null), refresh())} />}
    </>
  );
}

const LINK = /^(\/[A-Za-z0-9/_\-?=&.%]*|https:\/\/\S+)$/;

function BannerDialog({ banner, onClose, onDone }: { banner: Banner | null; onClose: () => void; onDone: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(banner?.image_url ?? null);
  const [f, setF] = useState({
    title: banner?.title ?? "",
    city_id: banner?.city_id ?? "",
    deep_link: banner?.deep_link ?? "",
    starts_at: banner ? toIstInput(banner.starts_at) : "",
    ends_at: banner?.ends_at ? toIstInput(banner.ends_at) : "",
    is_active: banner?.is_active ?? true,
  });
  const cities = useCities();
  const linkOk = !f.deep_link || LINK.test(f.deep_link);
  const datesOk = !f.ends_at || !f.starts_at || f.ends_at > f.starts_at;
  const m = useMutation({
    mutationFn: async () => {
      const media = file ? await uploadImage("/admin/media/banner-image", file) : null;
      const body = {
        ...(media && { image_media_id: media.media_id }),
        title: f.title.trim() || null,
        city_id: f.city_id || null,
        deep_link: f.deep_link || null,
        ...(f.starts_at && { starts_at: fromIstInput(f.starts_at) }),
        ends_at: f.ends_at ? fromIstInput(f.ends_at) : null,
        is_active: f.is_active,
      };
      return banner ? patch(`/admin/banners/${banner.id}`, body) : post("/admin/banners", { ...body, title: f.title.trim() || undefined });
    },
    onSuccess: onDone,
  });
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const x = e.target.files?.[0] ?? null;
    setFile(x);
    if (x) setPreview(URL.createObjectURL(x));
  };
  const canSave = (banner || file) && linkOk && datesOk && !m.isPending;

  return (
    <Dialog open title={banner ? "Edit banner" : "Add banner"} onClose={onClose}>
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (canSave) m.mutate();
        }}
      >
        <label className="group relative grid aspect-[16/7] cursor-pointer place-items-center overflow-hidden rounded-xl border border-dashed border-zinc-300 bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800">
          {preview ? (
            // eslint-disable-next-line @next/next/no-img-element -- local preview / storage-hosted image
            <img src={preview} alt="" className="absolute inset-0 size-full object-cover" />
          ) : (
            <span className="flex flex-col items-center gap-1 text-sm text-zinc-500">
              <ImagePlus className="size-6" aria-hidden /> Choose image (JPG, PNG or WebP, max 5 MB, wide 16:7)
            </span>
          )}
          <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={pick} />
        </label>
        <Label text="Title shown on the banner (optional)">
          <Input value={f.title} maxLength={120} onChange={(e) => setF({ ...f, title: e.target.value })} />
        </Label>
        <Label text="Area">
          <Select value={f.city_id} onChange={(e) => setF({ ...f, city_id: e.target.value })} options={[{ value: "", label: "All areas" }, ...(cities.data ?? []).map((c) => ({ value: c.id, label: c.name ?? c.slug }))]} />
        </Label>
        <p className="-mt-2 text-xs text-zinc-500">With an area, only customers who chose that city in the app see it.</p>
        <Label text="Link (optional): app path like /service/<id> or an https:// URL">
          <Input value={f.deep_link} onChange={(e) => setF({ ...f, deep_link: e.target.value.trim() })} placeholder="/category/wedding-venues" />
        </Label>
        {!linkOk && <p className="-mt-2 text-xs text-red-600">Use an app path starting with / or an https:// link.</p>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Label text="Show from (IST, optional)">
            <Input type="datetime-local" value={f.starts_at} onChange={(e) => setF({ ...f, starts_at: e.target.value })} />
          </Label>
          <Label text="Show until (IST, optional)">
            <Input type="datetime-local" value={f.ends_at} onChange={(e) => setF({ ...f, ends_at: e.target.value })} />
          </Label>
        </div>
        {!datesOk && <p className="-mt-2 text-xs text-red-600">End must be after start.</p>}
        <label className="inline-flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-4 accent-indigo-700" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} />
          Enabled
        </label>
        {m.error && <p className="text-sm text-red-600">{errorMessage(m.error)}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={!canSave}>
            {m.isPending ? "Saving…" : banner ? "Save" : "Add banner"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
