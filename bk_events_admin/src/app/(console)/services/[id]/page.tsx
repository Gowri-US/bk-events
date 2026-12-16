"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Star } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { PublishPanel } from "@/components/listings/publish-panel";
import { RequirePerm } from "@/components/require-perm";
import { Button, Card, Dialog, Dl, Empty, ErrorBox, Input, Label, Loading, PageHeader, StatusBadge, Table, Td, Textarea } from "@/components/ui";
import { errorMessage, get, post, type Money } from "@/lib/api";
import { date, dateTime, humanize, i18n, cap } from "@/lib/format";

type L10n = Record<string, string> | null;
type Service = {
  id: string;
  slug: string;
  status: string;
  rejection_reason: string | null;
  category: { id: string; slug: string; booking_model: string };
  title: L10n;
  description: L10n;
  attributes: Record<string, unknown> | null;
  address: Record<string, string> | null;
  lat: number | null;
  lng: number | null;
  service_radius_km: number | null;
  min_guests: number | null;
  max_guests: number | null;
  advance_pct: number;
  balance_due_days: number;
  min_lead_days: number;
  max_advance_days: number;
  instant_book: boolean;
  allow_offline_balance: boolean;
  price_from: Money | null;
  cancellation_policy: { id: string; name: string; tiers: { min_days: number; refund_pct: number }[] } | null;
  media: { id: string; kind: string; url: string; thumb_url: string | null; caption: string | null; status: string }[];
  packages: { id: string; name: L10n; description: L10n; price_model: string; price: Money; min_qty: number | null; max_qty: number | null; included_hours: number | null; is_active: boolean; items: { id: string; name: string; course: string | null; is_veg: boolean | null }[] }[];
  addons: { id: string; name: L10n; price_model: string; price: Money; max_qty: number | null; is_active: boolean }[];
  vendor: { id: string; name: string; status: string; gst_registered: boolean };
  is_featured: boolean;
  featured_until: string | null;
  rating: { avg: number; count: number };
  bookings: number;
  resources: { id: string; name: string; type: string; capacity_mode: string; seating: number | null; qty_per_booking: number; is_pool: boolean }[];
  history: { action: string; actor: string; reason: string | null; at: string }[];
  published_at: string | null;
  updated_at: string;
};

type Action = "APPROVE" | "REJECT" | "HIDE" | "REMOVE";

/** Moderation transitions the backend allows (service-rules.ts). */
const ACTIONS: Record<string, Action[]> = {
  PENDING_REVIEW: ["APPROVE", "REJECT", "REMOVE"],
  PUBLISHED: ["HIDE", "REMOVE"],
  INACTIVE: ["REMOVE"],
  REJECTED: ["REMOVE"],
  DRAFT: ["REMOVE"],
};

const HELP: Record<Action, string> = {
  APPROVE: "Publish the listing. Customers can find and book it. If this is the vendor's first live listing and their bank is verified, the vendor becomes active.",
  REJECT: "Send it back to the vendor with the reason. They can fix it and resubmit.",
  HIDE: "Take it off the marketplace (inactive) without deleting it. Existing bookings are not affected.",
  REMOVE: "Remove the listing for good (policy violation, duplicate, fraud). Existing bookings are not affected. The vendor cannot restore it.",
};

export default function ServicePage() {
  return (
    <RequirePerm perm="service:moderate">
      <ServiceDetail />
    </RequirePerm>
  );
}

function ServiceDetail() {
  const { id } = useParams<{ id: string }>();
  const [action, setAction] = useState<Action | null>(null);
  const [featuring, setFeaturing] = useState(false);
  const { data: s, error, isLoading } = useQuery({ queryKey: ["service", id], queryFn: () => get<Service>(`/admin/services/${id}`) });

  if (isLoading) return <Loading />;
  if (!s) return <ErrorBox error={error ?? "Listing not found"} />;
  const actions = ACTIONS[s.status] ?? [];

  return (
    <>
      <PageHeader
        title={i18n(s.title)}
        sub={
          <span className="inline-flex flex-wrap items-center gap-2">
            <StatusBadge status={s.status} /> {cap(s.category.slug)} · {humanize(s.category.booking_model)} · by{" "}
            <Link href={`/vendors/${s.vendor.id}`} className="text-indigo-700 hover:underline dark:text-indigo-400">{s.vendor.name}</Link>
            {s.vendor.status !== "ACTIVE" && <StatusBadge status={s.vendor.status} />}
          </span>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            {s.status === "PUBLISHED" && (
              <Button variant="secondary" onClick={() => setFeaturing(true)}>
                <Star className="size-4" aria-hidden /> {s.is_featured ? "Featured" : "Feature"}
              </Button>
            )}
            {actions.map((a) => (
              <Button key={a} variant={a === "APPROVE" ? "primary" : a === "REMOVE" || a === "REJECT" ? "danger" : "secondary"} onClick={() => setAction(a)}>
                {humanize(a)}
              </Button>
            ))}
          </div>
        }
      />

      {s.rejection_reason && s.status !== "PUBLISHED" && (
        <p className="mb-4 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950 dark:text-red-300">Last reason given to vendor: {s.rejection_reason}</p>
      )}

      {(s.status === "DRAFT" || s.status === "REJECTED") && <PublishPanel serviceId={s.id} />}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Content">
          <div className="space-y-3 text-sm">
            {s.title?.ml && <p className="text-zinc-500">{s.title.ml}</p>}
            <p className="whitespace-pre-wrap">{i18n(s.description)}</p>
            {s.description?.ml && <details><summary className="cursor-pointer text-zinc-500">Malayalam description</summary><p className="mt-1 whitespace-pre-wrap">{s.description.ml}</p></details>}
          </div>
        </Card>
        <Card title="Booking terms">
          <Dl
            items={[
              ["Price from", s.price_from?.formatted ?? "—"],
              ["Guests", s.min_guests || s.max_guests ? `${s.min_guests ?? "–"} to ${s.max_guests ?? "–"}` : null],
              ["Advance", `${s.advance_pct}% · balance ${s.balance_due_days} day(s) before`],
              ["Booking window", `${s.min_lead_days} to ${s.max_advance_days} days ahead`],
              ["Instant book", s.instant_book ? "Yes" : "No (vendor approves)"],
              ["Offline balance", s.allow_offline_balance ? "Allowed" : "No"],
              ["GST", s.vendor.gst_registered ? "Vendor charges GST" : "Not registered (no GST)"],
              ["Cancellation", s.cancellation_policy ? <>{s.cancellation_policy.name}<div className="text-xs text-zinc-500">{s.cancellation_policy.tiers.map((t) => `${t.min_days}+ days before: ${t.refund_pct}% back`).join(" · ")}</div></> : null],
              ["Location", [s.address && Object.values(s.address).filter(Boolean).join(", "), s.lat !== null && `${s.lat.toFixed(5)}, ${s.lng?.toFixed(5)}`, s.service_radius_km && `serves ${s.service_radius_km} km`].filter(Boolean).join(" · ") || null],
            ]}
          />
        </Card>
      </div>

      <Card title={`Photos & videos (${s.media.length})`} className="mt-4">
        {s.media.length ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
            {s.media.map((m) => (
              <a key={m.id} href={m.url} target="_blank" rel="noopener noreferrer" className="group block">
                {m.kind !== "IMAGE" ? (
                  <div className="flex aspect-square items-center justify-center rounded bg-zinc-100 text-xs text-zinc-500 dark:bg-zinc-800">{humanize(m.kind)}</div>
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element -- moderation preview of arbitrary CDN images
                  <img src={m.thumb_url ?? m.url} alt={m.caption ?? "Listing photo"} loading="lazy" className="aspect-square w-full rounded object-cover group-hover:opacity-90" />
                )}
                {m.status !== "READY" && <StatusBadge status={m.status} />}
                {m.caption && <p className="mt-1 truncate text-xs text-zinc-500">{m.caption}</p>}
              </a>
            ))}
          </div>
        ) : (
          <Empty text="No media" />
        )}
      </Card>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title="Packages">
          {s.packages.length ? (
            <ul className="divide-y divide-zinc-100 text-sm dark:divide-zinc-800">
              {s.packages.map((p) => (
                <li key={p.id} className="py-2">
                  <div className="flex justify-between gap-2">
                    <span className="font-medium">{i18n(p.name)} {!p.is_active && <span className="text-xs text-zinc-500">(inactive)</span>}</span>
                    <span className="tabular-nums">{p.price.formatted} <span className="text-xs text-zinc-500">{humanize(p.price_model)}</span></span>
                  </div>
                  {p.description && <p className="text-xs text-zinc-500">{i18n(p.description)}</p>}
                  {p.items.length > 0 && <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">{p.items.map((i) => i.name).join(", ")}</p>}
                </li>
              ))}
            </ul>
          ) : (
            <Empty text="No packages" />
          )}
          {s.addons.length > 0 && (
            <>
              <h3 className="mt-4 mb-1 text-xs font-semibold text-zinc-500 uppercase">Add-ons</h3>
              <ul className="space-y-1 text-sm">
                {s.addons.map((a) => (
                  <li key={a.id} className="flex justify-between gap-2"><span>{i18n(a.name)}</span><span className="tabular-nums">{a.price.formatted} <span className="text-xs text-zinc-500">{humanize(a.price_model)}</span></span></li>
                ))}
              </ul>
            </>
          )}
        </Card>
        <Card title="Details & resources">
          <Attributes attrs={s.attributes} />
          <h3 className="mt-4 mb-1 text-xs font-semibold text-zinc-500 uppercase">Linked resources</h3>
          {s.resources.length ? (
            <Table head={["Name", "Type", "Capacity"]}>
              {s.resources.map((r) => (
                <tr key={r.id}>
                  <Td>{r.name}{r.is_pool && <span className="text-xs text-zinc-500"> · pool</span>}</Td>
                  <Td>{humanize(r.type)}</Td>
                  <Td>{humanize(r.capacity_mode)}{r.seating ? ` · ${r.seating} seats` : ""}</Td>
                </tr>
              ))}
            </Table>
          ) : (
            <p className="text-sm text-zinc-500">None linked.</p>
          )}
        </Card>
      </div>

      <Card title="Moderation history" className="mt-4">
        {s.history.length ? (
          <ol className="space-y-2 text-sm">
            {s.history.map((h, i) => (
              <li key={i} className="border-l-2 border-zinc-200 pl-3 dark:border-zinc-700">
                <span className="font-medium">{humanize(h.action)}</span> <span className="text-xs text-zinc-500">by {humanize(h.actor)} · {dateTime(h.at)}</span>
                {h.reason && <p className="text-zinc-600 dark:text-zinc-400">{h.reason}</p>}
              </li>
            ))}
          </ol>
        ) : (
          <Empty text="Not moderated yet" />
        )}
        <p className="mt-3 text-xs text-zinc-500">{s.bookings} booking(s) · published {date(s.published_at)} · updated {dateTime(s.updated_at)}</p>
      </Card>

      {action && <ModerateDialog service={s} action={action} onClose={() => setAction(null)} />}
      {featuring && <FeatureDialog service={s} onClose={() => setFeaturing(false)} />}
    </>
  );
}

function Attributes({ attrs }: { attrs: Record<string, unknown> | null }) {
  const entries = Object.entries(attrs ?? {}).filter(([, v]) => v !== null && v !== "" && !(Array.isArray(v) && !v.length));
  if (!entries.length) return <p className="text-sm text-zinc-500">No category details filled in.</p>;
  const show = (v: unknown): string =>
    Array.isArray(v) ? v.map(show).join(", ") : typeof v === "boolean" ? (v ? "Yes" : "No") : typeof v === "object" ? Object.entries(v as object).map(([k, x]) => `${k}: ${show(x)}`).join(", ") : String(v);
  return <Dl items={entries.map(([k, v]) => [humanize(k), show(v)])} />;
}

function invalidate(qc: ReturnType<typeof useQueryClient>, id: string) {
  qc.invalidateQueries({ queryKey: ["service", id] });
  qc.invalidateQueries({ queryKey: ["services"] });
  qc.invalidateQueries({ queryKey: ["dashboard"] });
}

function ModerateDialog({ service, action, onClose }: { service: Service; action: Action; onClose: () => void }) {
  const qc = useQueryClient();
  const [reason, setReason] = useState("");
  const needsReason = action !== "APPROVE";
  const m = useMutation({
    mutationFn: () => post(`/admin/services/${service.id}/moderate`, { action, ...(reason.trim() && { reason: reason.trim() }) }),
    onSuccess: () => (invalidate(qc, service.id), onClose()),
  });

  return (
    <Dialog open title={`${humanize(action)} — ${i18n(service.title)}`} onClose={onClose}>
      <div className="space-y-4 text-sm">
        <p className="text-zinc-600 dark:text-zinc-400">{HELP[action]}</p>
        <Label text={needsReason ? "Reason (required, the vendor sees this)" : "Note (optional)"}>
          <Textarea rows={3} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Label>
        <ErrorBox error={m.error ? errorMessage(m.error) : null} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant={action === "APPROVE" ? "primary" : "danger"} disabled={m.isPending || (needsReason && !reason.trim())} onClick={() => m.mutate()}>
            {m.isPending ? "Saving…" : humanize(action)}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function FeatureDialog({ service, onClose }: { service: Service; onClose: () => void }) {
  const qc = useQueryClient();
  const [tomorrow] = useState(() => new Date(Date.now() + 86_400_000 + 5.5 * 3_600_000).toISOString().slice(0, 10));
  const [until, setUntil] = useState(service.featured_until ? service.featured_until.slice(0, 10) : "");
  const m = useMutation({
    // End of the chosen IST day.
    mutationFn: (stop: boolean) => post(`/admin/services/${service.id}/feature`, { until: stop ? null : new Date(`${until}T23:59:59+05:30`).toISOString() }),
    onSuccess: () => (invalidate(qc, service.id), onClose()),
  });

  return (
    <Dialog open title="Feature listing" onClose={onClose}>
      <div className="space-y-4 text-sm">
        <p className="text-zinc-600 dark:text-zinc-400">Featured listings rank first in search and appear on the home screen until the date below.</p>
        {service.is_featured && <p>Currently featured until {date(service.featured_until)}.</p>}
        <Label text="Feature until (end of day, IST)">
          <Input type="date" min={tomorrow} value={until} onChange={(e) => setUntil(e.target.value)} />
        </Label>
        <ErrorBox error={m.error ? errorMessage(m.error) : null} />
        <div className="flex justify-end gap-2">
          {service.is_featured && <Button variant="danger" disabled={m.isPending} onClick={() => m.mutate(true)}>Stop featuring</Button>}
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button disabled={m.isPending || !until} onClick={() => m.mutate(false)}>{m.isPending ? "Saving…" : "Save"}</Button>
        </div>
      </div>
    </Dialog>
  );
}
