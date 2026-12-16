"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, ImagePlus, Send, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button, Card, Empty, ErrorBox, Input, Label, Loading, Pager, Select, StatusBadge, Table, Td, Textarea } from "@/components/ui";
import { errorMessage, get, post, uploadImage, type Page } from "@/lib/api";
import { useCities } from "@/lib/catalog";
import { dateTime } from "@/lib/format";
import { PhoneStatus, usePushSettings } from "./push-settings";

type Audience = "CUSTOMER" | "VENDOR" | "ALL";
type Campaign = {
  id: string;
  title: string;
  body: string;
  image_url: string | null;
  deep_link: string | null;
  audience: Audience;
  city: { id: string; name: string } | null;
  status: "QUEUED" | "SENDING" | "SENT";
  recipients: number;
  push_sent: number;
  created_at: string;
  sent_at: string | null;
};

const AUDIENCES: { value: Audience; label: string }[] = [
  { value: "CUSTOMER", label: "Customers" },
  { value: "VENDOR", label: "Vendors" },
  { value: "ALL", label: "Customers and vendors" },
];
const who = (a: Audience) => AUDIENCES.find((x) => x.value === a)!.label;
const STATUS = { QUEUED: ["SCHEDULED", "Waiting"], SENDING: ["SCHEDULED", "Sending"], SENT: ["ACTIVE", "Sent"] } as const;
const LINK = /^\/[A-Za-z0-9/_\-?=&.%]*$/;
const EMPTY = { title: "", body: "", audience: "CUSTOMER" as Audience, city_id: "", deep_link: "" };

export function SendPush() {
  const settings = usePushSettings();
  return (
    <div className="space-y-5">
      {settings.data && <PhoneStatus s={settings.data} />}
      <Compose />
      <History />
    </div>
  );
}

function Compose() {
  const qc = useQueryClient();
  const cities = useCities();
  const [f, setFields] = useState(EMPTY);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  // One key and one upload per message: a double click, or a retry after a lost reply, never notifies people twice.
  const [key, setKey] = useState(() => crypto.randomUUID());
  const uploaded = useRef<string | null>(null);
  const setF = (next: typeof EMPTY) => {
    setFields(next);
    setKey(crypto.randomUUID());
  };
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);
  const reach = useQuery({ queryKey: ["push", "reach", f.audience, f.city_id], queryFn: () => get<{ people: number }>("/admin/push-campaigns/reach", { audience: f.audience, city_id: f.city_id || undefined }) });
  const people = reach.data?.people;
  const linkOk = !f.deep_link || LINK.test(f.deep_link);

  const choose = (x: File | null) => {
    setFile(x);
    uploaded.current = null;
    setKey(crypto.randomUUID());
    setPreview(x ? URL.createObjectURL(x) : null);
  };
  const m = useMutation({
    mutationFn: async () => {
      if (file && !uploaded.current) uploaded.current = (await uploadImage("/admin/media/banner-image", file)).media_id;
      return post("/admin/push-campaigns", { title: f.title.trim(), body: f.body.trim(), audience: f.audience, city_id: f.city_id || null, deep_link: f.deep_link || null, image_media_id: uploaded.current }, key);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["push", "list"] });
      setF(EMPTY);
      choose(null);
    },
  });
  const ready = f.title.trim() && f.body.trim() && linkOk && !!people && !m.isPending;
  const area = cities.data?.find((c) => c.id === f.city_id)?.name;
  const send = () => confirm(`Send “${f.title.trim()}” to ${people} ${people === 1 ? "person" : "people"}${area ? ` in ${area}` : ""}? This cannot be undone.`) && m.mutate();

  return (
    <Card title="Send a notification">
      <div className="grid gap-8 lg:grid-cols-[1fr_20rem]">
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Label text="Send to"><Select value={f.audience} onChange={(e) => setF({ ...f, audience: e.target.value as Audience })} options={AUDIENCES} /></Label>
            <Label text="Area"><Select value={f.city_id} onChange={(e) => setF({ ...f, city_id: e.target.value })} options={[{ value: "", label: "All areas" }, ...(cities.data ?? []).map((c) => ({ value: c.id, label: c.name ?? c.slug }))]} /></Label>
          </div>
          <Label text="Title"><Input value={f.title} maxLength={80} placeholder="Onam offers are here" onChange={(e) => setF({ ...f, title: e.target.value })} /></Label>
          <Label text="Message"><Textarea rows={3} value={f.body} maxLength={300} placeholder="Book a venue this week and save." onChange={(e) => setF({ ...f, body: e.target.value })} /></Label>
          <div>
            <span className="mb-1 block text-sm font-medium">Image (optional)</span>
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-dashed border-zinc-300 px-4 py-2.5 text-sm hover:border-indigo-500 focus-within:outline-2 focus-within:outline-indigo-500 dark:border-zinc-700">
                <ImagePlus className="size-4" aria-hidden /> {file ? "Change image" : "Choose image"}
                <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => (choose(e.target.files?.[0] ?? null), (e.target.value = ""))} />
              </label>
              {file && <Button variant="ghost" onClick={() => choose(null)}><X className="size-4" aria-hidden /> Remove</Button>}
              <span className="text-xs text-zinc-500">JPG, PNG or WebP, max 5 MB, wide looks best</span>
            </div>
          </div>
          <Label text="Opens this screen when tapped (optional)"><Input value={f.deep_link} placeholder="/service/<id>" onChange={(e) => setF({ ...f, deep_link: e.target.value.trim() })} /></Label>
          {!linkOk && <p className="-mt-2 text-xs text-red-600">Use an app path that starts with /.</p>}
          <ErrorBox error={m.error ? errorMessage(m.error) : reach.error} />
          <div className="flex flex-wrap items-center gap-4">
            <Button disabled={!ready} onClick={send}><Send className="size-4" aria-hidden /> {m.isPending ? "Sending…" : "Send now"}</Button>
            <span role="status" className="text-sm text-zinc-500">{m.isSuccess && !f.title ? "On its way. See the log below." : people === undefined ? "" : people === 0 ? "Nobody matches this choice." : `Reaches ${people} ${people === 1 ? "person" : "people"}`}</span>
          </div>
        </div>
        <Preview title={f.title} body={f.body} image={preview} />
      </div>
    </Card>
  );
}

/** Roughly how a phone shows it. */
function Preview({ title, body, image }: { title: string; body: string; image: string | null }) {
  return (
    <div className="self-start rounded-3xl bg-zinc-200/70 p-4 dark:bg-zinc-800" aria-label="Preview">
      <div className="overflow-hidden rounded-2xl bg-white shadow-md dark:bg-zinc-950">
        <div className="p-4">
          <p className="flex items-center gap-1.5 text-xs text-zinc-500"><Bell className="size-3.5" aria-hidden /> BK Events, now</p>
          <p className="mt-1.5 text-sm font-semibold break-words">{title || "Title"}</p>
          <p className="text-sm break-words text-zinc-600 dark:text-zinc-400">{body || "Your message"}</p>
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element -- local preview */}
        {image && <img src={image} alt="" className="aspect-[2/1] w-full object-cover" />}
      </div>
    </div>
  );
}

function History() {
  const [page, setPage] = useState(1);
  const { data, error, isLoading } = useQuery({
    queryKey: ["push", "list", page],
    queryFn: () => get<Page<Campaign>>("/admin/push-campaigns", { page, page_size: 10 }),
    placeholderData: keepPreviousData,
    refetchInterval: (q) => (q.state.data?.data.some((c) => c.status !== "SENT") ? 3000 : false),
  });
  return (
    <Card title="Sent notifications">
      <ErrorBox error={error} />
      {isLoading ? (
        <Loading />
      ) : !data?.data.length ? (
        <Empty text="Nothing sent yet." />
      ) : (
        <>
          <Table head={["Notification", "Sent to", "In the app", "To phones", "When", "Status"]}>
            {data.data.map((c) => (
              <tr key={c.id}>
                <Td>
                  <div className="flex max-w-md items-center gap-3">
                    {/* eslint-disable-next-line @next/next/no-img-element -- storage-hosted image */}
                    {c.image_url && <img src={c.image_url} alt="" className="h-11 w-16 shrink-0 rounded-lg object-cover" loading="lazy" />}
                    <div className="min-w-0"><p className="truncate font-medium">{c.title}</p><p className="line-clamp-2 text-xs text-zinc-500">{c.body}</p></div>
                  </div>
                </Td>
                <Td>{who(c.audience)}<div className="text-xs text-zinc-500">{c.city?.name ?? "All areas"}</div></Td>
                <Td className="tabular-nums">{c.recipients}</Td>
                <Td className="tabular-nums">{c.push_sent}</Td>
                <Td className="whitespace-nowrap">{dateTime(c.sent_at ?? c.created_at)}</Td>
                <Td><StatusBadge status={STATUS[c.status][0]} label={STATUS[c.status][1]} /></Td>
              </tr>
            ))}
          </Table>
          <Pager page={data.page.page} pageSize={data.page.page_size} total={data.page.total} onPage={setPage} />
        </>
      )}
    </Card>
  );
}
