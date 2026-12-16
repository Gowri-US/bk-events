"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, Camera, Check, ExternalLink, ImageOff, Pencil, Plus, ShieldCheck, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { RequirePerm } from "@/components/require-perm";
import { VendorBilling } from "@/components/billing/vendor-billing";
import { QuickDecisionDialog } from "@/components/vendor-decision";
import { Button, Card, cx, Dialog, Dl, Empty, ErrorBox, Input, Label, Loading, Select, StatusBadge, Table, Td, Textarea } from "@/components/ui";
import { api, errorMessage, get, patch, post, uploadImage, type Money } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { date, dateTime, humanize, cap } from "@/lib/format";

type Doc = { id: string; doc_type: string; mime: string; status: "PENDING" | "APPROVED" | "REJECTED"; review_note: string | null; reviewed_at: string | null; expires_on: string | null; created_at: string };
type Vendor = {
  id: string;
  business_name: string;
  legal_type: string;
  status: string;
  description: string | null;
  logo_url: string | null;
  cover_url: string | null;
  city_id: string | null;
  services: { id: string; title: string | null; status: string; category: string; price_from: Money | null; images: { id: string; url: string; thumb_url: string | null }[] }[];
  owner: { id: string; fullName: string | null; phone: string | null; email: string | null };
  phone: string | null;
  email: string | null;
  address: Record<string, string> | null;
  gstin: string | null;
  pan_last4: string | null;
  fssai_no: string | null;
  commission_override_bps: number | null;
  verified_at: string | null;
  categories: { id: string; slug: string; status: string; required_doc_types: string[] }[];
  documents: Doc[];
  bank_accounts: { id: string; holder_name: string; account_last4: string; ifsc: string; bank_name: string | null; status: string; is_primary: boolean; cooling_until: string | null }[];
  history: { from: string | null; to: string; actor_id: string | null; note: string | null; field_issues: { field: string; issue: string }[] | null; at: string }[];
  unapproved_required_docs: string[];
  counts: { services: number; staff: number; bookings: number };
};

type Action = "START_REVIEW" | "APPROVE" | "REJECT" | "SUSPEND" | "REACTIVATE";
type Review = { status: "APPROVED" | "REJECTED"; note?: string };

const LABEL: Record<Action, string> = { START_REVIEW: "Start review", APPROVE: "Accept", REJECT: "Reject", SUSPEND: "Block", REACTIVATE: "Unblock" };

/** Actions the backend allows from each status (mirrors vendor-status.ts). */
const ACTIONS: Record<string, Action[]> = {
  PENDING: [],
  RESUBMITTED: [],
  UNDER_REVIEW: [],
  APPROVED: ["SUSPEND"],
  ACTIVE: ["SUSPEND"],
  SUSPENDED: ["REACTIVATE"],
};

export default function VendorPage() {
  return (
    <RequirePerm perm="vendor:read">
      <VendorDetail />
    </RequirePerm>
  );
}

function VendorDetail() {
  const { id } = useParams<{ id: string }>();
  const { can } = useAuth();
  const qc = useQueryClient();
  const { data: v, error, isLoading } = useQuery({ queryKey: ["vendor", id], queryFn: () => get<Vendor>(`/admin/vendors/${id}`) });
  const [reviews, setReviews] = useState<Record<string, Review>>({});
  const [dialog, setDialog] = useState<Action | null>(null);

  if (isLoading) return <Loading />;
  if (!v) return <ErrorBox error={error ?? "Vendor not found"} />;

  const reviewing = v.status === "UNDER_REVIEW" && can("vendor:verify");
  const actions = can("vendor:verify") ? (ACTIONS[v.status] ?? []) : [];
  const onDone = () => {
    setDialog(null);
    setReviews({});
    qc.invalidateQueries({ queryKey: ["vendor", id] });
    qc.invalidateQueries({ queryKey: ["vendors"] });
    qc.invalidateQueries({ queryKey: ["dashboard"] });
  };

  return (
    <>
      <Link href="/vendors" className="text-sm text-zinc-500 hover:underline">← Vendors</Link>
      <VendorHero vendor={v} actions={actions} onAction={setDialog} canManage={can("vendor:verify")} onChanged={onDone} reviews={reviews} />

      {reviewing && v.unapproved_required_docs.length > 0 && (
        <p className="mb-4 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          Required documents not yet approved: {v.unapproved_required_docs.map(humanize).join(", ")}. Mark them below before approving.
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Business">
          <Dl
            items={[
              ["Owner", <>{v.owner.fullName ?? "—"}<div className="text-xs text-zinc-500">{[v.owner.phone, v.owner.email].filter(Boolean).join(" · ")}</div></>],
              ["Business phone", v.phone],
              ["Business email", v.email],
              ["Address", v.address ? Object.values(v.address).filter(Boolean).join(", ") : null],
              ["GSTIN", v.gstin ?? "Not registered"],
              ["PAN", v.pan_last4 ? `••••••${v.pan_last4}` : null],
              ["FSSAI", v.fssai_no],
              ["Commission", <CommissionOverride key="c" vendor={v} />],
              ["Billing", <VendorBilling key="b" vendorId={v.id} />],
              ["Verified", v.verified_at ? dateTime(v.verified_at) : "Not yet"],
            ]}
          />
        </Card>
        <Card title="Categories & bank">
          <ul className="mb-4 space-y-1 text-sm">
            {v.categories.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-2">
                <span>{cap(c.slug)}</span>
                <StatusBadge status={c.status} />
              </li>
            ))}
          </ul>
          {v.bank_accounts.length ? (
            v.bank_accounts.map((b) => (
              <div key={b.id} className="border-t border-zinc-100 pt-2 text-sm dark:border-zinc-800">
                <div className="flex items-center justify-between">
                  <span>{b.holder_name} · ••••{b.account_last4}</span>
                  <StatusBadge status={b.status} />
                </div>
                <div className="text-xs text-zinc-500">
                  {b.ifsc} {b.bank_name && `· ${b.bank_name}`} {b.is_primary && "· primary"} {b.cooling_until && `· cooling until ${dateTime(b.cooling_until)}`}
                </div>
              </div>
            ))
          ) : (
            <p className="text-sm text-zinc-500">No bank account added.</p>
          )}
        </Card>
      </div>

      <Gallery vendor={v} />

      <Card title="Documents" className="mt-4">
        {v.documents.length ? (
          <Table head={reviewing ? ["Type", "Uploaded", "Status", "File", "Your review"] : ["Type", "Uploaded", "Status", "File"]}>
            {v.documents.map((d) => (
              <tr key={d.id}>
                <Td>
                  {humanize(d.doc_type)}
                  {d.expires_on && <div className="text-xs text-zinc-500">expires {date(d.expires_on)}</div>}
                </Td>
                <Td className="whitespace-nowrap">{date(d.created_at)}</Td>
                <Td>
                  <StatusBadge status={d.status} />
                  {d.review_note && <div className="text-xs text-zinc-500">{d.review_note}</div>}
                </Td>
                <Td>{can("vendor:verify") ? <DocLink vendorId={v.id} docId={d.id} /> : "—"}</Td>
                {reviewing && (
                  <Td>
                    <DocReview value={reviews[d.id]} onChange={(r) => setReviews((s) => { const n = { ...s }; if (r) n[d.id] = r; else delete n[d.id]; return n; })} />
                  </Td>
                )}
              </tr>
            ))}
          </Table>
        ) : (
          <Empty text="No documents uploaded" />
        )}
      </Card>

      <Card title="Verification history" className="mt-4">
        {v.history.length ? (
          <ol className="space-y-3 text-sm">
            {v.history.map((h, i) => (
              <li key={i} className="border-l-2 border-zinc-200 pl-3 dark:border-zinc-700">
                <div className="flex flex-wrap items-center gap-2">
                  {h.from && <><StatusBadge status={h.from} /> →</>} <StatusBadge status={h.to} />
                  <span className="text-xs text-zinc-500">{dateTime(h.at)}</span>
                </div>
                {h.note && <p className="mt-1">{h.note}</p>}
                {h.field_issues?.length ? (
                  <ul className="mt-1 list-disc pl-5 text-xs text-zinc-600 dark:text-zinc-400">
                    {h.field_issues.map((f, j) => <li key={j}><b>{f.field}</b>: {f.issue}</li>)}
                  </ul>
                ) : null}
              </li>
            ))}
          </ol>
        ) : (
          <Empty text="No history yet" />
        )}
      </Card>

      {dialog && <ActionDialog vendor={v} action={dialog} reviews={reviews} onClose={() => setDialog(null)} onDone={onDone} />}
    </>
  );
}

/** Documents are private; each view fetches a 5-minute signed URL (and is audited). */
function DocLink({ vendorId, docId }: { vendorId: string; docId: string }) {
  const [err, setErr] = useState<string | null>(null);
  const open = async () => {
    setErr(null);
    // Open the tab synchronously so pop-up blockers allow it, then point it at the signed URL.
    const tab = window.open("about:blank", "_blank");
    try {
      const { url } = await get<{ url: string }>(`/admin/vendors/${vendorId}/documents/${docId}/url`);
      if (tab) {
        tab.opener = null;
        tab.location.href = url;
      } else window.location.assign(url);
    } catch (e) {
      tab?.close();
      setErr(errorMessage(e));
    }
  };
  return (
    <>
      <button onClick={open} className="inline-flex items-center gap-1 text-indigo-700 hover:underline dark:text-indigo-400">
        View <ExternalLink className="size-3" aria-hidden />
      </button>
      {err && <div className="text-xs text-red-600">{err}</div>}
    </>
  );
}

function DocReview({ value, onChange }: { value: Review | undefined; onChange: (r: Review | undefined) => void }) {
  return (
    <div className="space-y-1">
      <div className="flex gap-1">
        {(["APPROVED", "REJECTED"] as const).map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={value?.status === s}
            onClick={() => onChange(value?.status === s ? undefined : { status: s, note: value?.note })}
            className={cx(
              "rounded border px-2 py-1 text-xs",
              value?.status === s ? (s === "APPROVED" ? "border-emerald-600 bg-emerald-600 text-white" : "border-red-600 bg-red-600 text-white") : "border-zinc-300 dark:border-zinc-700",
            )}
          >
            {s === "APPROVED" ? "Approve" : "Reject"}
          </button>
        ))}
      </div>
      {value?.status === "REJECTED" && <Input placeholder="Reason (shown to vendor)" value={value.note ?? ""} maxLength={500} onChange={(e) => onChange({ ...value, note: e.target.value })} className="py-1 text-xs" />}
    </div>
  );
}

function ActionDialog({ vendor, action, reviews, onClose, onDone }: { vendor: Vendor; action: Action; reviews: Record<string, Review>; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState("");
  const [issues, setIssues] = useState<{ field: string; issue: string }[]>([]);
  const pendingCats = vendor.categories.filter((c) => c.status === "PENDING");
  const [cats, setCats] = useState<string[]>(pendingCats.map((c) => c.id));
  const docReviews = Object.entries(reviews).map(([document_id, r]) => ({ document_id, status: r.status, ...(r.note?.trim() && { note: r.note.trim() }) }));

  const m = useMutation({
    mutationFn: () =>
      post(`/admin/vendors/${vendor.id}/verification`, {
        action,
        ...(note.trim() && { note: note.trim() }),
        ...((action === "APPROVE" || action === "REJECT") && docReviews.length && { document_reviews: docReviews }),
        ...(action === "REJECT" && { field_issues: issues.filter((i) => i.field.trim() && i.issue.trim()) }),
        ...(action === "APPROVE" && pendingCats.length && { approved_category_ids: cats }),
      }),
    onSuccess: onDone,
  });

  const needsNote = action === "SUSPEND" || action === "REACTIVATE";
  const rejectedDocs = docReviews.filter((d) => d.status === "REJECTED").length;

  return (
    <Dialog open title={`${LABEL[action]} — ${vendor.business_name}`} onClose={onClose}>
      <div className="space-y-4 text-sm">
        {(action === "APPROVE" || action === "REJECT") && (
          <p className="text-zinc-600 dark:text-zinc-400">
            {docReviews.length ? `${docReviews.length} document review(s) will be saved${rejectedDocs ? `, ${rejectedDocs} rejected` : ""}.` : "No document reviews marked."}
          </p>
        )}
        {action === "APPROVE" && pendingCats.length > 0 && (
          <fieldset className="space-y-1">
            <legend className="mb-1 font-medium">Approve categories</legend>
            {pendingCats.map((c) => (
              <label key={c.id} className="flex items-center gap-2">
                <input type="checkbox" checked={cats.includes(c.id)} onChange={(e) => setCats((s) => (e.target.checked ? [...s, c.id] : s.filter((x) => x !== c.id)))} />
                {cap(c.slug)}
              </label>
            ))}
          </fieldset>
        )}
        {action === "REJECT" && (
          <div className="space-y-2">
            <div className="font-medium">What should the vendor fix?</div>
            {issues.map((it, i) => (
              <div key={i} className="flex gap-2">
                <Input placeholder="Field (e.g. gstin)" value={it.field} maxLength={80} className="w-36" onChange={(e) => setIssues((s) => s.map((x, j) => (j === i ? { ...x, field: e.target.value } : x)))} />
                <Input placeholder="Issue" value={it.issue} maxLength={300} onChange={(e) => setIssues((s) => s.map((x, j) => (j === i ? { ...x, issue: e.target.value } : x)))} />
                <Button variant="ghost" aria-label="Remove" onClick={() => setIssues((s) => s.filter((_, j) => j !== i))}><X className="size-4" /></Button>
              </div>
            ))}
            <Button variant="secondary" onClick={() => setIssues((s) => [...s, { field: "", issue: "" }])}><Plus className="size-4" /> Add field issue</Button>
          </div>
        )}
        <Label text={needsNote ? "Note (required)" : "Note (optional)"}>
          <Textarea rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
        </Label>
        <ErrorBox error={m.error ? errorMessage(m.error) : null} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button
            variant={action === "REJECT" || action === "SUSPEND" ? "danger" : "primary"}
            disabled={m.isPending || (needsNote && !note.trim()) || (action === "APPROVE" && pendingCats.length > 0 && cats.length === 0 && !vendor.categories.some((c) => c.status === "APPROVED"))}
            onClick={() => m.mutate()}
          >
            {m.isPending ? "Saving…" : LABEL[action]}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

/** Per-vendor commission override (beats every rule); empty = use the rules. */
function CommissionOverride({ vendor }: { vendor: Vendor }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [rate, setRate] = useState(vendor.commission_override_bps === null ? "" : String(vendor.commission_override_bps / 100));
  const m = useMutation({
    mutationFn: () => api("PATCH", `/admin/vendors/${vendor.id}/commission`, { body: { rate_bps: rate === "" ? null : Math.round(Number(rate) * 100) } }),
    onSuccess: () => {
      setEditing(false);
      qc.invalidateQueries({ queryKey: ["vendor", vendor.id] });
    },
  });
  const label = vendor.commission_override_bps === null ? "Commission rules apply" : `${vendor.commission_override_bps / 100}% (override)`;
  if (!editing)
    return (
      <span className="inline-flex items-center gap-2">
        {label}
        {can("commission:write") && <button className="text-xs text-indigo-700 hover:underline dark:text-indigo-400" onClick={() => setEditing(true)}>Change</button>}
      </span>
    );
  const n = Number(rate);
  const valid = rate === "" || (n >= 0 && n <= 30);
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <Input type="number" min={0} max={30} step={0.01} placeholder="Use rules" value={rate} onChange={(e) => setRate(e.target.value)} className="w-28 py-1" />
        <span>%</span>
        <Button className="px-2 py-1 text-xs" disabled={!valid || m.isPending} onClick={() => m.mutate()}>Save</Button>
        <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => setEditing(false)}>Cancel</Button>
      </div>
      <p className="text-xs text-zinc-500">New bookings only. Leave empty to go back to the rules.</p>
      {m.error && <p className="text-xs text-red-600">{errorMessage(m.error)}</p>}
    </div>
  );
}

function VendorHero({ vendor: v, actions, onAction, canManage, onChanged, reviews }: { vendor: Vendor; actions: Action[]; onAction: (a: Action) => void; canManage: boolean; onChanged: () => void; reviews: Record<string, Review> }) {
  const [quick, setQuick] = useState<"ACCEPT" | "REJECT" | null>(null);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const awaiting = v.status === "PENDING" || v.status === "RESUBMITTED" || v.status === "UNDER_REVIEW";
  const addr = v.address ? [v.address.line1, v.address.locality, v.address.city].filter(Boolean).join(", ") : "";
  const rows: [string, React.ReactNode][] = [
    ["Vendor ID", <span key="id" className="font-mono text-xs text-red-600 dark:text-red-400">{v.id.slice(0, 8).toUpperCase()}</span>],
    ["Business name", v.business_name],
    ["Owner", v.owner.fullName ?? "—"],
    ["Address", addr || "—"],
    ["Email", v.email ?? v.owner.email ?? "—"],
    ["Phone", v.phone ?? v.owner.phone ?? "—"],
    ["Status", <StatusBadge key="s" status={v.status} />],
    ["Type", `${humanize(v.legal_type)} · ${v.counts.services} services · ${v.counts.bookings} bookings`],
  ];
  return (
    <section className="mt-3 mb-5 rounded-2xl border border-zinc-200/80 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-t-2xl border-b border-zinc-100 bg-zinc-50 px-5 py-3 dark:border-zinc-800 dark:bg-zinc-800/50">
        <h1 className="min-w-0 truncate text-xl font-semibold tracking-tight">{v.business_name}</h1>
        {canManage && (
          <div className="flex flex-wrap gap-2">
            {awaiting && (
              <>
                <Button variant="success" onClick={() => setQuick("ACCEPT")}>
                  <Check className="size-4" aria-hidden /> Accept
                </Button>
                <Button variant="danger" onClick={() => setQuick("REJECT")}>
                  <X className="size-4" aria-hidden /> Reject
                </Button>
              </>
            )}
            {actions.map((a) => (
              <Button key={a} variant={a === "REJECT" || a === "SUSPEND" ? "danger" : "primary"} onClick={() => onAction(a)}>
                {a === "SUSPEND" ? <Ban className="size-4" aria-hidden /> : a === "REACTIVATE" ? <ShieldCheck className="size-4" aria-hidden /> : a === "APPROVE" ? <Check className="size-4" aria-hidden /> : a === "REJECT" ? <X className="size-4" aria-hidden /> : null}
                {LABEL[a]}
              </Button>
            ))}
            <Button variant="secondary" onClick={() => setEditing(true)}>
              <Pencil className="size-4" aria-hidden /> Edit
            </Button>
            <Button variant="ghost" onClick={() => setDeleting(true)} className="border border-red-200 text-red-600 hover:bg-red-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950">
              <Trash2 className="size-4" aria-hidden /> Delete
            </Button>
          </div>
        )}
      </div>
      {/* Details left (two label/value columns), fixed-size profile image right. */}
      <div className="flex flex-col-reverse gap-6 p-5 lg:flex-row lg:items-start">
        <dl className="grid min-w-0 flex-1 gap-x-8 gap-y-3 sm:grid-cols-2">
          {rows.map(([k, val]) => (
            <div key={k} className="grid grid-cols-[110px_1fr] items-center gap-3">
              <dt className="text-sm text-zinc-500">{k}</dt>
              <dd className="min-w-0 truncate rounded-lg border border-zinc-200 px-3 py-2 text-sm dark:border-zinc-700">{val}</dd>
            </div>
          ))}
        </dl>
        <ProfileImageBox vendor={v} canManage={canManage} onChanged={onChanged} />
      </div>
      {v.description && <p className="border-t border-zinc-100 px-5 py-3 text-sm text-zinc-600 dark:border-zinc-800 dark:text-zinc-300">{v.description}</p>}
      {quick && <QuickDecisionDialog vendor={v} reviews={reviews} decision={quick} onClose={() => setQuick(null)} onDone={() => (setQuick(null), onChanged())} />}
      {editing && <EditVendorDialog vendor={v} onClose={() => setEditing(false)} onDone={() => (setEditing(false), onChanged())} />}
      {deleting && <DeleteVendorDialog vendor={v} onClose={() => setDeleting(false)} />}
    </section>
  );
}

/** Recommended upload size for the 15:8 box (shown at 450 × 240). Server limit 5 MB. */
const PROFILE_IMAGE_HINT = "900 × 480 px (15:8) · JPG/PNG/WebP · max 5 MB";

/** Vendor profile image: fixed 450 × 240 rectangle (cover-fit), camera button bottom right to upload/replace. */
function ProfileImageBox({ vendor: v, canManage, onChanged }: { vendor: Vendor; canManage: boolean; onChanged: () => void }) {
  const m = useMutation({
    mutationFn: async (file: File) => {
      const media = await uploadImage("/admin/media/vendor-logo", file);
      return patch(`/admin/vendors/${v.id}`, { logo_media_id: media.media_id });
    },
    onSuccess: onChanged,
  });
  return (
    <div className="w-full shrink-0 lg:w-[450px]">
      <div className="relative aspect-[15/8] w-full overflow-hidden rounded-xl bg-zinc-100 dark:bg-zinc-800">
        {v.logo_url ? (
          // eslint-disable-next-line @next/next/no-img-element -- storage-hosted image
          <img src={v.logo_url} alt={`${v.business_name} profile image`} className="absolute inset-0 size-full object-cover" />
        ) : (
          <div className="grid size-full place-items-center text-sm text-zinc-500">
            <span className="flex flex-col items-center gap-1">
              <ImageOff className="size-6" aria-hidden /> No profile image
            </span>
          </div>
        )}
        {m.isPending && <div className="absolute inset-0 grid place-items-center bg-white/80 text-sm font-medium dark:bg-zinc-900/80">Uploading…</div>}
        {canManage && (
          <label className="absolute right-0 bottom-0 grid size-12 cursor-pointer place-items-center rounded-tl-xl bg-teal-700 text-white hover:bg-teal-800 focus-within:ring-2 focus-within:ring-white" title="Upload profile image">
            <Camera className="size-5" aria-hidden />
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              aria-label={v.logo_url ? "Change profile image" : "Upload profile image"}
              disabled={m.isPending}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) m.mutate(f);
                e.target.value = "";
              }}
            />
          </label>
        )}
      </div>
      {canManage && <p className="mt-1.5 text-right text-xs text-zinc-500">{PROFILE_IMAGE_HINT}</p>}
      {m.error && <p className="mt-1 text-xs text-red-600">{errorMessage(m.error)}</p>}
    </div>
  );
}

/** Photos from the vendor's listings (public images). */
function Gallery({ vendor: v }: { vendor: Vendor }) {
  const [view, setView] = useState<string | null>(null);
  const withImages = v.services.filter((s) => s.images.length);
  return (
    <Card title={`Listings & photos (${v.services.length})`} className="mt-4">
      {v.services.length === 0 ? (
        <Empty text="No listings yet" />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {v.services.map((s) => (
            <article key={s.id} className="overflow-hidden rounded-xl border border-zinc-200 dark:border-zinc-800">
              <div className="relative aspect-[16/10] bg-zinc-100 dark:bg-zinc-800">
                {s.images[0] ? (
                  <button className="size-full" onClick={() => setView(s.images[0]!.url)} aria-label={`View photo of ${s.title ?? "listing"}`}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- storage-hosted image */}
                    <img src={s.images[0].thumb_url ?? s.images[0].url} alt="" className="size-full object-cover" loading="lazy" />
                  </button>
                ) : (
                  <span className="grid size-full place-items-center text-zinc-400">
                    <ImageOff className="size-6" aria-hidden />
                  </span>
                )}
                <span className="absolute top-2 left-2">
                  <StatusBadge status={s.status} />
                </span>
              </div>
              <div className="space-y-2 p-3">
                <div className="flex items-start justify-between gap-2">
                  <Link href={`/services/${s.id}`} className="font-medium hover:underline">
                    {s.title ?? "Untitled"}
                  </Link>
                  {s.price_from && <span className="text-sm whitespace-nowrap text-zinc-500">from {s.price_from.formatted}</span>}
                </div>
                <div className="text-xs text-zinc-500">{cap(s.category)}</div>
                {s.images.length > 1 && (
                  <div className="flex gap-1.5 overflow-x-auto">
                    {s.images.slice(1).map((im) => (
                      <button key={im.id} onClick={() => setView(im.url)} aria-label="View photo" className="shrink-0">
                        {/* eslint-disable-next-line @next/next/no-img-element -- storage-hosted image */}
                        <img src={im.thumb_url ?? im.url} alt="" className="size-12 rounded-md object-cover" loading="lazy" />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
      {withImages.length === 0 && v.services.length > 0 && <p className="mt-3 text-xs text-zinc-500">No photos uploaded yet — vendors add them from the vendor app.</p>}
      {view && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/80 p-4" onMouseDown={() => setView(null)} role="dialog" aria-modal="true" aria-label="Photo">
          {/* eslint-disable-next-line @next/next/no-img-element -- storage-hosted image */}
          <img src={view} alt="" className="max-h-[90vh] max-w-full rounded-lg shadow-2xl" />
        </div>
      )}
    </Card>
  );
}

const LEGAL = ["INDIVIDUAL", "PROPRIETORSHIP", "PARTNERSHIP", "LLP", "COMPANY", "TRUST"];

function EditVendorDialog({ vendor: v, onClose, onDone }: { vendor: Vendor; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ business_name: v.business_name, legal_type: v.legal_type, phone: v.phone ?? "", email: v.email ?? "", description: v.description ?? "" });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const phoneOk = !f.phone || /^\+[1-9]\d{7,14}$/.test(f.phone.replace(/\s/g, ""));
  const m = useMutation({
    mutationFn: () =>
      api("PATCH", `/admin/vendors/${v.id}`, {
        body: {
          business_name: f.business_name.trim(),
          legal_type: f.legal_type,
          phone: f.phone.trim() ? f.phone.replace(/\s/g, "") : null,
          email: f.email.trim() || null,
          description: f.description.trim() || null,
        },
      }),
    onSuccess: onDone,
  });
  return (
    <Dialog open title="Edit vendor" onClose={onClose}>
      <form className="space-y-3" onSubmit={(e) => (e.preventDefault(), m.mutate())}>
        <Label text="Business name">
          <Input value={f.business_name} onChange={set("business_name")} maxLength={150} required minLength={2} />
        </Label>
        <Label text="Legal type">
          <Select value={f.legal_type} onChange={set("legal_type")} options={LEGAL.map((l) => ({ value: l, label: humanize(l) }))} />
        </Label>
        <div className="grid gap-3 sm:grid-cols-2">
          <Label text="Business phone">
            <Input value={f.phone} onChange={set("phone")} placeholder="+919876543210" />
            {!phoneOk && <span className="text-xs text-red-600">Use +91 followed by the number</span>}
          </Label>
          <Label text="Business email">
            <Input type="email" value={f.email} onChange={set("email")} />
          </Label>
        </div>
        <Label text="About">
          <Textarea rows={3} maxLength={2000} value={f.description} onChange={set("description")} />
        </Label>
        <p className="text-xs text-zinc-500">The owner&apos;s sign-in phone and KYC details (GSTIN, PAN, bank) are changed by the vendor and re-verified.</p>
        <ErrorBox error={m.error ? errorMessage(m.error) : null} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={m.isPending || !phoneOk || f.business_name.trim().length < 2}>
            {m.isPending ? "Saving…" : "Save changes"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function DeleteVendorDialog({ vendor: v, onClose }: { vendor: Vendor; onClose: () => void }) {
  const qc = useQueryClient();
  const router = useRouter();
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState("");
  const m = useMutation({
    mutationFn: () => api("DELETE", `/admin/vendors/${v.id}`, { body: { reason: reason.trim() } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["vendors"] });
      router.replace("/vendors");
    },
  });
  return (
    <Dialog open title={`Delete ${v.business_name}?`} onClose={onClose}>
      <div className="space-y-4 text-sm">
        <p className="text-zinc-600 dark:text-zinc-300">
          The vendor and all {v.counts.services} listing(s) disappear from the apps and staff lose access. Past bookings, invoices and payouts are kept. Not allowed while the vendor has active bookings — block them instead.
        </p>
        <Label text="Reason (recorded in the audit log)">
          <Textarea rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Label>
        <Label text="Type DELETE to confirm">
          <Input value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </Label>
        <ErrorBox error={m.error ? errorMessage(m.error) : null} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" disabled={m.isPending || confirm !== "DELETE" || reason.trim().length < 3} onClick={() => m.mutate()}>
            {m.isPending ? "Deleting…" : "Delete vendor"}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
