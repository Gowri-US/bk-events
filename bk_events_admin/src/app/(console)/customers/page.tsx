"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Globe, Plus, Smartphone, UserPlus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { RequirePerm } from "@/components/require-perm";
import { Button, Card, Dialog, Empty, ErrorBox, Input, Label, Loading, PageHeader, Pager, Select, StatusBadge, Table, Td } from "@/components/ui";
import { errorMessage, get, post, type Money, type Page } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useCities } from "@/lib/catalog";
import { date, cap } from "@/lib/format";

type CustomerRow = {
  id: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  status: string;
  city: string | null;
  bookings: number;
  gbv: Money;
  joined_at: string;
  last_login_at: string | null;
  platforms: string[];
};

export default function CustomersPage() {
  return (
    <RequirePerm perm="customer:read">
      <CustomerList />
    </RequirePerm>
  );
}

const PLATFORM: Record<string, { label: string; icon: typeof Globe }> = {
  android: { label: "Android", icon: Smartphone },
  ios: { label: "iOS", icon: Smartphone },
  web: { label: "Web", icon: Globe },
  mobile: { label: "Mobile app", icon: Smartphone },
};

function Platforms({ list }: { list: string[] }) {
  if (!list.length) return <span className="text-xs text-zinc-400">Never signed in</span>;
  return (
    <div className="flex flex-wrap gap-1">
      {list.map((p) => {
        const meta = PLATFORM[p] ?? { label: p, icon: Smartphone };
        const Icon = meta.icon;
        return (
          <span key={p} className="inline-flex items-center gap-1 rounded-full bg-zinc-100 px-2 py-0.5 text-xs text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
            <Icon className="size-3" aria-hidden /> {meta.label}
          </span>
        );
      })}
    </div>
  );
}

function CustomerList() {
  const { can } = useAuth();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [hasBookings, setHasBookings] = useState("");
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const { data, error, isLoading } = useQuery({
    queryKey: ["customers", q, status, hasBookings, page],
    queryFn: () => get<Page<CustomerRow>>("/admin/customers", { q: q.trim(), status, has_bookings: hasBookings, page, page_size: 20 }),
    placeholderData: keepPreviousData,
  });

  return (
    <>
      <PageHeader
        title="Customers"
        sub="People who book on BK Events."
        actions={
          can("customer:write") && (
            <Button onClick={() => setAdding(true)}>
              <Plus className="size-4" aria-hidden /> Add customer
            </Button>
          )
        }
      />
      <Card>
        <div className="mb-4 flex flex-wrap gap-2">
          <Input aria-label="Search" className="max-w-xs" placeholder="Name, phone or email" value={q} onChange={(e) => (setQ(e.target.value), setPage(1))} />
          <Select aria-label="Status" className="w-40" options={["", "ACTIVE", "SUSPENDED", "DELETED"]} value={status} onChange={(e) => (setStatus(e.target.value), setPage(1))} />
          <Select
            aria-label="Bookings"
            className="w-44"
            options={[{ value: "", label: "Any bookings" }, { value: "true", label: "Has bookings" }, { value: "false", label: "No bookings" }]}
            value={hasBookings}
            onChange={(e) => (setHasBookings(e.target.value), setPage(1))}
          />
        </div>
        <ErrorBox error={error} />
        {isLoading ? (
          <Loading />
        ) : !data?.data.length ? (
          <Empty text="No customers match" />
        ) : (
          <>
            <Table head={["Customer", "Platform used", "City", "Bookings", "Booking value", "Joined", "Last sign-in", "Status"]}>
              {data.data.map((c) => (
                <tr key={c.id} className="hover:bg-zinc-50 dark:hover:bg-zinc-800/50">
                  <Td>
                    <Link href={`/customers/${c.id}`} className="flex items-center gap-3">
                      <span className="grid size-9 shrink-0 place-items-center rounded-full bg-indigo-100 text-xs font-semibold text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200">
                        {(c.name ?? "?").trim().slice(0, 1).toUpperCase() || "?"}
                      </span>
                      <span>
                        <span className="font-medium text-indigo-700 hover:underline dark:text-indigo-300">{c.name ?? "Unnamed"}</span>
                        <span className="block text-xs text-zinc-500">{[c.phone, c.email].filter(Boolean).join(" · ")}</span>
                      </span>
                    </Link>
                  </Td>
                  <Td><Platforms list={c.platforms ?? []} /></Td>
                  <Td>{cap(c.city)}</Td>
                  <Td className="tabular-nums">{c.bookings}</Td>
                  <Td className="tabular-nums">{c.gbv.formatted}</Td>
                  <Td className="whitespace-nowrap">{date(c.joined_at)}</Td>
                  <Td className="whitespace-nowrap">{date(c.last_login_at)}</Td>
                  <Td><StatusBadge status={c.status} /></Td>
                </tr>
              ))}
            </Table>
            <Pager page={data.page.page} pageSize={data.page.page_size} total={data.page.total} onPage={setPage} />
          </>
        )}
      </Card>
      {adding && <AddCustomerDialog onClose={() => setAdding(false)} />}
    </>
  );
}

/** Creates a customer account. They sign in to the customer app with this phone (OTP), or email + password when both are set. */
function AddCustomerDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const router = useRouter();
  const cities = useCities().data ?? [];
  const [f, setF] = useState({ full_name: "", phone: "", email: "", password: "", confirm: "", city_id: "" });
  const [touched, setTouched] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((s) => ({ ...s, [k]: e.target.value }));
  const digits = f.phone.replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "");
  const errors = {
    full_name: f.full_name.trim().length >= 2 ? null : "Enter the customer's name",
    phone: /^[6-9]\d{9}$/.test(digits) ? null : "Enter a 10-digit Indian mobile number",
    email: !f.email.trim() || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim()) ? null : "Enter a valid email",
    password: !f.password || f.password.length >= 10 ? null : "At least 10 characters",
    confirm: f.confirm === f.password ? null : "Passwords do not match",
  };
  const valid = Object.values(errors).every((e) => !e);
  const m = useMutation({
    mutationFn: () =>
      post<{ id: string }>("/admin/customers", {
        full_name: f.full_name.trim(),
        phone: `+91${digits}`,
        ...(f.email.trim() && { email: f.email.trim() }),
        ...(f.email.trim() && f.password && { password: f.password }),
        ...(f.city_id && { city_id: f.city_id }),
      }),
    onSuccess: (c) => {
      qc.invalidateQueries({ queryKey: ["customers"] });
      router.push(`/customers/${c.id}`);
    },
  });
  const err = (k: keyof typeof errors) => touched && errors[k] && <span className="text-xs text-red-600">{errors[k]}</span>;

  return (
    <Dialog open title="Add customer" onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          setTouched(true);
          if (valid) m.mutate();
        }}
      >
        <Label text="Full name">
          <Input value={f.full_name} onChange={set("full_name")} maxLength={120} autoFocus />
          {err("full_name")}
        </Label>
        <div className="grid gap-3 sm:grid-cols-2">
          <Label text="Phone number">
            <div className="flex">
              <span className="grid place-items-center rounded-l-lg border border-r-0 border-zinc-300 bg-zinc-50 px-2 text-sm text-zinc-500 dark:border-zinc-700 dark:bg-zinc-800">+91</span>
              <Input className="rounded-l-none" inputMode="numeric" value={f.phone} onChange={set("phone")} maxLength={14} placeholder="98765 43210" />
            </div>
            {err("phone")}
          </Label>
          <Label text="City (optional)">
            <Select value={f.city_id} onChange={set("city_id")} options={[{ value: "", label: "—" }, ...cities.map((c) => ({ value: c.id, label: c.name ?? c.slug }))]} />
          </Label>
        </div>
        <Label text="Email (optional)">
          <Input type="email" value={f.email} onChange={set("email")} autoComplete="off" />
          {err("email")}
        </Label>
        {f.email.trim() && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Label text="Password (optional)">
              <Input type="password" value={f.password} onChange={set("password")} autoComplete="new-password" maxLength={128} />
              {err("password")}
            </Label>
            <Label text="Confirm password">
              <Input type="password" value={f.confirm} onChange={set("confirm")} autoComplete="new-password" maxLength={128} />
              {err("confirm")}
            </Label>
          </div>
        )}
        <p className="flex gap-2 rounded-lg bg-zinc-50 px-3 py-2 text-xs text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
          <UserPlus className="size-4 shrink-0" aria-hidden /> The customer signs in to the app with this phone number (OTP){f.email.trim() && f.password ? ", or with email and password" : ""}.
        </p>
        <ErrorBox error={m.error ? errorMessage(m.error) : null} />
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={m.isPending}>
            {m.isPending ? "Creating…" : "Create customer"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
