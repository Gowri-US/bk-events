"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, CheckCircle2, Plus, ShieldCheck, XCircle } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { RequirePerm } from "@/components/require-perm";
import { VendorAvatar } from "@/components/vendor-avatar";
import { QuickDecisionDialog, type DecisionVendor } from "@/components/vendor-decision";
import { Button, Card, cx, Dialog, Empty, ErrorBox, Input, Label, Loading, PageHeader, Pager, Select, StatusBadge, Table, Td, Textarea } from "@/components/ui";
import { errorMessage, get, post, type Page } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { flattenCategories, useCategories, useCities } from "@/lib/catalog";
import { ago, cap, date } from "@/lib/format";

type VendorRow = {
  id: string;
  business_name: string;
  status: string;
  logo_url: string | null;
  city: string | null;
  categories: { slug: string; status: string }[];
  owner: { name: string | null; phone: string | null };
  rating: { avg: number; count: number };
  waiting_since: string;
  created_at: string;
};

type Tab = "main" | "blocked";
const TABS: { key: Tab; label: string; sub: string }[] = [
  { key: "main", label: "Vendors", sub: "New sign-ups and approved businesses. Accept ✓ or reject ✗ new vendors here." },
  { key: "blocked", label: "Blocked", sub: "Blocked vendors are hidden from customers. Unblock to move them back to the vendor list." },
];
/** Status filter inside the main tab (blocked/rejected have their own tabs). */
const MAIN_STATUSES = ["", "PENDING", "RESUBMITTED", "UNDER_REVIEW", "APPROVED", "ACTIVE"];
const AWAITING = new Set(["PENDING", "RESUBMITTED", "UNDER_REVIEW"]);

export default function VendorsPage() {
  return (
    <RequirePerm perm="vendor:read">
      <VendorList />
    </RequirePerm>
  );
}

type Pending = { kind: "ACCEPT" | "REJECT"; id: string } | { kind: "BLOCK" | "UNBLOCK"; row: VendorRow };

function VendorList() {
  const { can } = useAuth();
  const [tab, setTab] = useState<Tab>("main");
  const [status, setStatus] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const qc = useQueryClient();
  const { data, error, isLoading } = useQuery({
    queryKey: ["vendors", tab, status, q, page],
    queryFn: () => get<Page<VendorRow>>("/admin/vendors", { tab, status: tab === "main" ? status : "", q: q.trim(), page, page_size: 20 }),
    placeholderData: keepPreviousData,
  });
  const counts = useQuery({
    queryKey: ["vendors", "tab-counts"],
    queryFn: async () => {
      const b = await get<Page<VendorRow>>("/admin/vendors", { tab: "blocked", page_size: 1 });
      return { blocked: b.page.total };
    },
  });
  const queue = tab === "main" && AWAITING.has(status);
  const canManage = can("vendor:verify");
  const done = () => {
    setPending(null);
    qc.invalidateQueries({ queryKey: ["vendors"] });
    qc.invalidateQueries({ queryKey: ["dashboard"] });
  };
  const current = TABS.find((t) => t.key === tab)!;

  return (
    <>
      <PageHeader
        title="Vendors"
        sub={queue ? "Verification queue — oldest first." : current.sub}
        actions={
          canManage && (
            <Button onClick={() => setAdding(true)}>
              <Plus className="size-4" aria-hidden /> Add vendor
            </Button>
          )
        }
      />
      <div role="tablist" aria-label="Vendor lists" className="mb-4 inline-flex rounded-xl border border-zinc-200 bg-white p-1 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
        {TABS.map((t) => {
          const n = t.key === "blocked" ? counts.data?.blocked : undefined;
          return (
            <button
              key={t.key}
              role="tab"
              aria-selected={tab === t.key}
              onClick={() => (setTab(t.key), setPage(1))}
              className={cx(
                "flex items-center gap-2 rounded-lg px-4 py-1.5 text-sm font-medium transition-colors",
                tab === t.key ? "bg-indigo-700 text-white shadow-sm" : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800",
              )}
            >
              {t.label}
              {n !== undefined && n > 0 && <span className={cx("rounded-full px-1.5 text-xs", tab === t.key ? "bg-white/20" : "bg-zinc-100 dark:bg-zinc-800")}>{n}</span>}
            </button>
          );
        })}
      </div>
      <Card>
        <div className="mb-4 flex flex-wrap gap-2">
          {tab === "main" && <Select aria-label="Status" className="w-48" options={MAIN_STATUSES} value={status} onChange={(e) => (setStatus(e.target.value), setPage(1))} />}
          <Input aria-label="Search" className="max-w-xs" placeholder="Name, phone, email or GSTIN" value={q} onChange={(e) => (setQ(e.target.value), setPage(1))} />
        </div>
        <ErrorBox error={error} />
        {isLoading ? (
          <Loading />
        ) : !data?.data.length ? (
          <Empty text={tab === "blocked" ? "No blocked vendors" :"No vendors match"} />
        ) : (
          <>
            <Table head={["Business", "Categories", "City", "Owner", queue ? "Waiting" : "Joined", "Status", ...(canManage ? ["Actions"] : [])]}>
              {data.data.map((v) => (
                <tr key={v.id} className="hover:bg-zinc-50 dark:hover:bg-zinc-800/50">
                  <Td>
                    <Link href={`/vendors/${v.id}`} className="flex items-center gap-3">
                      <VendorAvatar name={v.business_name} url={v.logo_url} />
                      <span>
                        <span className="font-medium text-indigo-700 hover:underline dark:text-indigo-300">{v.business_name}</span>
                        {v.rating.count > 0 && <span className="block text-xs text-zinc-500">★ {v.rating.avg.toFixed(1)} ({v.rating.count})</span>}
                      </span>
                    </Link>
                  </Td>
                  <Td className="text-xs">{v.categories.map((c) => cap(c.slug)).join(", ") || "—"}</Td>
                  <Td>{cap(v.city)}</Td>
                  <Td>
                    {v.owner.name ?? "—"}
                    <div className="text-xs text-zinc-500">{v.owner.phone}</div>
                  </Td>
                  <Td className="whitespace-nowrap">{queue ? ago(v.waiting_since) : date(v.created_at)}</Td>
                  <Td><StatusBadge status={v.status} /></Td>
                  {canManage && (
                    <Td className="whitespace-nowrap">
                      <RowActions row={v} onPick={setPending} />
                    </Td>
                  )}
                </tr>
              ))}
            </Table>
            <Pager page={data.page.page} pageSize={data.page.page_size} total={data.page.total} onPage={setPage} />
          </>
        )}
      </Card>
      {adding && <AddVendorDialog onClose={() => setAdding(false)} />}
      {pending && (pending.kind === "ACCEPT" || pending.kind === "REJECT") && <DecisionLoader id={pending.id} decision={pending.kind} onClose={() => setPending(null)} onDone={done} />}
      {pending && (pending.kind === "BLOCK" || pending.kind === "UNBLOCK") && <BlockDialog row={pending.row} block={pending.kind === "BLOCK"} onClose={() => setPending(null)} onDone={done} />}
    </>
  );
}

const iconBtn = "grid size-8 place-items-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500";

/** ✓ accept / ✗ reject for new sign-ups; block for approved vendors; unblock in the Blocked tab. */
function RowActions({ row, onPick }: { row: VendorRow; onPick: (p: Pending) => void }) {
  if (AWAITING.has(row.status))
    return (
      <div className="flex items-center gap-1">
        <button className={cx(iconBtn, "text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950")} title="Accept" aria-label={`Accept ${row.business_name}`} onClick={() => onPick({ kind: "ACCEPT", id: row.id })}>
          <CheckCircle2 className="size-6" aria-hidden />
        </button>
        <button className={cx(iconBtn, "text-red-600 hover:bg-red-50 dark:hover:bg-red-950")} title="Reject" aria-label={`Reject ${row.business_name}`} onClick={() => onPick({ kind: "REJECT", id: row.id })}>
          <XCircle className="size-6" aria-hidden />
        </button>
      </div>
    );
  if (row.status === "APPROVED" || row.status === "ACTIVE")
    return (
      <button className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 px-2.5 py-1 text-xs font-medium text-zinc-700 hover:border-red-300 hover:bg-red-50 hover:text-red-700 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-red-950" onClick={() => onPick({ kind: "BLOCK", row })}>
        <Ban className="size-3.5" aria-hidden /> Block
      </button>
    );
  if (row.status === "SUSPENDED")
    return (
      <button className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-700" onClick={() => onPick({ kind: "UNBLOCK", row })}>
        <ShieldCheck className="size-3.5" aria-hidden /> Unblock
      </button>
    );
  return <span className="text-xs text-zinc-400">—</span>;
}

/** The decision needs the vendor's documents and bank status, so load the detail first. */
function DecisionLoader({ id, decision, onClose, onDone }: { id: string; decision: "ACCEPT" | "REJECT"; onClose: () => void; onDone: () => void }) {
  const { data, error } = useQuery({ queryKey: ["vendor", id], queryFn: () => get<DecisionVendor>(`/admin/vendors/${id}`) });
  if (error)
    return (
      <Dialog open title="Vendor" onClose={onClose}>
        <ErrorBox error={errorMessage(error)} />
      </Dialog>
    );
  if (!data) return null;
  return <QuickDecisionDialog vendor={data} decision={decision} onClose={onClose} onDone={onDone} />;
}

function BlockDialog({ row, block, onClose, onDone }: { row: VendorRow; block: boolean; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState("");
  const m = useMutation({
    mutationFn: () => post(`/admin/vendors/${row.id}/verification`, { action: block ? "SUSPEND" : "REACTIVATE", note: note.trim() }),
    onSuccess: onDone,
  });
  return (
    <Dialog open title={`${block ? "Block" : "Unblock"} ${row.business_name}?`} onClose={onClose}>
      <div className="space-y-4 text-sm">
        <p className="text-zinc-600 dark:text-zinc-300">
          {block
            ? "The vendor moves to the Blocked tab, their listings disappear from the customer app and they cannot take new bookings. Existing bookings are not cancelled."
            : "The vendor moves back to the vendor list. Customers see their listings again once the business is active (published listing + verified bank account)."}
        </p>
        <Label text="Reason (required, recorded in the audit log)">
          <Textarea rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} autoFocus />
        </Label>
        <ErrorBox error={m.error ? errorMessage(m.error) : null} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant={block ? "danger" : "success"} disabled={m.isPending || note.trim().length < 3} onClick={() => m.mutate()}>
            {m.isPending ? "Saving…" : block ? "Block vendor" : "Unblock vendor"}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

const PHONE = /^[6-9]\d{9}$/;

/** Admin-created vendors are approved right away and can sign in to the vendor app with this phone (OTP). */
function AddVendorDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const router = useRouter();
  const cats = flattenCategories(useCategories().data);
  const cities = useCities().data ?? [];
  const [f, setF] = useState({ name: "", email: "", password: "", confirm: "", phone: "", city_id: "", category_ids: [] as string[] });
  const [touched, setTouched] = useState(false);
  const set = (k: "name" | "email" | "password" | "confirm" | "phone" | "city_id") => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));

  const errors = {
    name: f.name.trim().length < 2 ? "Enter the business name" : null,
    email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim()) ? null : "Enter a valid email",
    phone: PHONE.test(f.phone) ? null : "Mobile number must be exactly 10 digits (starting 6–9)",
    password: f.password.length >= 10 ? null : "At least 10 characters",
    confirm: f.confirm === f.password ? null : "Passwords do not match",
  };
  const valid = Object.values(errors).every((e) => !e);

  const m = useMutation({
    mutationFn: () =>
      post<{ id: string }>("/admin/vendors", {
        name: f.name.trim(),
        email: f.email.trim(),
        password: f.password,
        phone: `+91${f.phone}`,
        ...(f.city_id && { city_id: f.city_id }),
        ...(f.category_ids.length && { category_ids: f.category_ids }),
      }),
    onSuccess: (v) => {
      qc.invalidateQueries({ queryKey: ["vendors"] });
      qc.invalidateQueries({ queryKey: ["admin-activity"] });
      router.push(`/vendors/${v.id}`);
    },
  });

  const err = (k: keyof typeof errors) => touched && errors[k] && <span className="text-xs text-red-600">{errors[k]}</span>;

  return (
    <Dialog open title="Add vendor" onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          setTouched(true);
          if (valid) m.mutate();
        }}
      >
        <Label text="Business name">
          <Input value={f.name} onChange={set("name")} maxLength={150} autoFocus />
          {err("name")}
        </Label>
        <div className="grid gap-3 sm:grid-cols-2">
          <Label text="Email">
            <Input type="email" value={f.email} onChange={set("email")} autoComplete="off" />
            {err("email")}
          </Label>
          <Label text="Phone number">
            <div className="flex">
              <span className="grid place-items-center rounded-l-lg border border-r-0 border-zinc-300 bg-zinc-50 px-2 text-sm text-zinc-500 dark:border-zinc-700 dark:bg-zinc-800">+91</span>
              <Input className="rounded-l-none" inputMode="numeric" value={f.phone} onChange={(e) => setF((s) => ({ ...s, phone: e.target.value.replace(/\D/g, "").slice(0, 10) }))} maxLength={10} placeholder="9876543210" />
            </div>
            {err("phone")}
          </Label>
          <Label text="Password">
            <Input type="password" value={f.password} onChange={set("password")} autoComplete="new-password" maxLength={128} />
            {err("password")}
          </Label>
          <Label text="Confirm password">
            <Input type="password" value={f.confirm} onChange={set("confirm")} autoComplete="new-password" maxLength={128} />
            {err("confirm")}
          </Label>
        </div>
        <Label text="City (optional)">
          <Select value={f.city_id} onChange={set("city_id")} options={[{ value: "", label: "—" }, ...cities.map((c) => ({ value: c.id, label: c.name ?? c.slug }))]} />
        </Label>
        {cats.length > 0 && (
          <fieldset>
            <legend className="mb-1 text-sm font-medium text-zinc-700 dark:text-zinc-300">Approved categories (optional)</legend>
            <div className="flex flex-wrap gap-2">
              {cats
                .filter((c) => c.depth === 0)
                .map((c) => {
                  const on = f.category_ids.includes(c.id);
                  return (
                    <button
                      type="button"
                      key={c.id}
                      aria-pressed={on}
                      onClick={() => setF((s) => ({ ...s, category_ids: on ? s.category_ids.filter((x) => x !== c.id) : [...s.category_ids, c.id] }))}
                      className={on ? "rounded-full bg-indigo-700 px-3 py-1 text-xs text-white" : "rounded-full border border-zinc-300 px-3 py-1 text-xs dark:border-zinc-700"}
                    >
                      {c.label}
                    </button>
                  );
                })}
            </div>
          </fieldset>
        )}
        <p className="rounded-lg bg-zinc-50 px-3 py-2 text-xs text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
          The vendor is approved immediately and signs in to the vendor app with this phone number (OTP). Customers see them once they publish a listing and add a verified bank account.
        </p>
        <ErrorBox error={m.error ? errorMessage(m.error) : null} />
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={m.isPending}>
            {m.isPending ? "Creating…" : "Create vendor"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
