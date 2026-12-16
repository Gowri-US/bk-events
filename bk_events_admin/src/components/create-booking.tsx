"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { Check, Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, cx, Dialog, ErrorBox, Input, Label, Select, Textarea } from "@/components/ui";
import { api, errorMessage, get, type Money, type Page } from "@/lib/api";
import { i18n } from "@/lib/format";

type CustomerHit = { id: string; name: string | null; phone: string | null; email: string | null; status: string };
type ServiceHit = { id: string; title: Record<string, string> | string; category: string; vendor: { name: string }; price_from: Money | null };
type ServiceDetail = {
  id: string;
  title: string;
  category: { name: string; booking_model: string };
  vendor: { name: string };
  packages: { id: string; name: string; price: Money; price_model: string }[];
};
type CalendarDay = { date: string; status: string; slots?: { key: string; name: Record<string, string> | string | null; status: string }[] };
type Quote = {
  quote_id: string;
  expires_at: string;
  lines: { type: string; name: string; qty: number; amount: Money }[];
  total: Money;
  schedule: { kind: string; amount: Money }[];
};

const istToday = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
const istInstant = (day: string, hm: string) => new Date(`${day}T${hm}:00+05:30`).toISOString();

/** Admin books a service for a customer. Uses the same quote → booking flow as the app (price, availability, holds). */
export function CreateBookingDialog({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const router = useRouter();
  const [customer, setCustomer] = useState<CustomerHit | null>(null);
  const [service, setService] = useState<ServiceHit | null>(null);
  const [cq, setCq] = useState("");
  const [sq, setSq] = useState("");
  const [packageId, setPackageId] = useState("");
  const [day, setDay] = useState("");
  const [slot, setSlot] = useState("");
  const [from, setFrom] = useState("10:00");
  const [to, setTo] = useState("18:00");
  const [checkOut, setCheckOut] = useState("");
  const [guests, setGuests] = useState("");
  const [notes, setNotes] = useState("");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [key] = useState(() => crypto.randomUUID());

  const customers = useQuery({
    queryKey: ["create-booking", "customers", cq],
    queryFn: () => get<Page<CustomerHit>>("/admin/customers", { q: cq.trim(), status: "ACTIVE", page_size: 6 }),
    enabled: !customer,
  });
  const services = useQuery({
    queryKey: ["create-booking", "services", sq],
    queryFn: () => get<Page<ServiceHit>>("/admin/services", { q: sq.trim(), status: "PUBLISHED", page_size: 6 }),
    enabled: !service,
  });
  const detail = useQuery({
    queryKey: ["create-booking", "service", service?.id],
    queryFn: () => get<ServiceDetail>(`/services/${service!.id}`),
    enabled: !!service,
  });
  const model = detail.data?.category.booking_model;
  const month = day.slice(0, 7);
  const calendar = useQuery({
    queryKey: ["create-booking", "calendar", service?.id, month],
    queryFn: () => get<{ days: CalendarDay[] }>(`/services/${service!.id}/calendar`, { month }),
    enabled: !!service && model === "SLOT" && !!month,
  });
  const slots = calendar.data?.days.find((d) => d.date === day)?.slots ?? [];

  const reset = () => setQuote(null);
  const when = (): Record<string, unknown> | null => {
    if (!day) return null;
    if (model === "SLOT") return slot ? { date: day, slot } : null;
    if (model === "TEAM" || model === "VEHICLE") return from && to ? { start_at: istInstant(day, from), end_at: istInstant(to > from ? day : addDay(day), to) } : null;
    if (model === "ROOM_INVENTORY") return checkOut > day ? { check_in: day, check_out: checkOut, qty: 1 } : null;
    return { date: day };
  };
  const req = when();
  const canQuote = !!customer && !!service && !!model && model !== "QUOTE_ONLY" && !!req && (detail.data!.packages.length === 0 || !!packageId);

  const priceIt = useMutation({
    mutationFn: () =>
      api<Quote>("POST", "/admin/bookings/quote", {
        body: { customer_id: customer!.id, service_id: service!.id, ...(packageId && { package_id: packageId }), ...req, ...(guests && { guests: Number(guests) }) },
      }),
    onSuccess: setQuote,
  });
  const book = useMutation({
    mutationFn: () =>
      api<{ id: string; code: string; status: string }>("POST", "/admin/bookings", {
        body: { customer_id: customer!.id, quote_id: quote!.quote_id, ...(notes.trim() && { customer_notes: notes.trim() }) },
        idempotencyKey: key,
      }),
    onSuccess: (b) => {
      onCreated();
      router.push(`/bookings/${b.id}`);
    },
  });

  return (
    <Dialog open title="Create booking for a customer" onClose={onClose}>
      <div className="space-y-4 text-sm">
        {/* 1. Customer */}
        <section>
          <h4 className="mb-1.5 font-medium">1. Customer</h4>
          {customer ? (
            <Picked title={customer.name ?? "Unnamed"} sub={[customer.phone, customer.email].filter(Boolean).join(" · ")} onChange={() => (setCustomer(null), reset())} />
          ) : (
            <Picker
              value={cq}
              onChange={setCq}
              placeholder="Search name, phone or email"
              loading={customers.isFetching}
              items={(customers.data?.data ?? []).map((c) => ({ id: c.id, title: c.name ?? "Unnamed", sub: [c.phone, c.email].filter(Boolean).join(" · "), pick: () => setCustomer(c) }))}
            />
          )}
        </section>

        {/* 2. Service */}
        <section>
          <h4 className="mb-1.5 font-medium">2. Service</h4>
          {service ? (
            <Picked title={i18n(service.title)} sub={`${service.vendor.name} · ${detail.data?.category.name ?? service.category}`} onChange={() => (setService(null), setPackageId(""), setSlot(""), reset())} />
          ) : (
            <Picker
              value={sq}
              onChange={setSq}
              placeholder="Search published listings"
              loading={services.isFetching}
              items={(services.data?.data ?? []).map((s) => ({ id: s.id, title: i18n(s.title), sub: `${s.vendor.name}${s.price_from ? ` · from ${s.price_from.formatted}` : ""}`, pick: () => setService(s) }))}
            />
          )}
        </section>

        {/* 3. Details */}
        {service && detail.data && (
          <section className="space-y-3">
            <h4 className="font-medium">3. Package & date</h4>
            {model === "QUOTE_ONLY" ? (
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900 dark:bg-amber-950 dark:text-amber-200">This listing is quote-only: the customer sends a quote request and the vendor replies with a price. It can&apos;t be booked directly.</p>
            ) : (
              <>
                {detail.data.packages.length > 0 && (
                  <Label text="Package">
                    <Select
                      value={packageId}
                      onChange={(e) => (setPackageId(e.target.value), reset())}
                      options={[{ value: "", label: "Choose a package" }, ...detail.data.packages.map((p) => ({ value: p.id, label: `${p.name} — ${p.price.formatted}` }))]}
                    />
                  </Label>
                )}
                <div className="grid gap-3 sm:grid-cols-2">
                  <Label text={model === "ROOM_INVENTORY" ? "Check-in" : "Date"}>
                    <Input type="date" min={istToday()} value={day} onChange={(e) => (setDay(e.target.value), setSlot(""), reset())} />
                  </Label>
                  {model === "ROOM_INVENTORY" ? (
                    <Label text="Check-out">
                      <Input type="date" min={day || istToday()} value={checkOut} onChange={(e) => (setCheckOut(e.target.value), reset())} />
                    </Label>
                  ) : (
                    <Label text="Guests (optional)">
                      <Input type="number" min={1} value={guests} onChange={(e) => (setGuests(e.target.value), reset())} />
                    </Label>
                  )}
                </div>
                {model === "SLOT" && day && (
                  <div>
                    <div className="mb-1 font-medium text-zinc-700 dark:text-zinc-300">Slot</div>
                    {calendar.isFetching ? (
                      <p className="text-zinc-500">Checking availability…</p>
                    ) : slots.length === 0 ? (
                      <p className="text-zinc-500">No slots on this date.</p>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        {slots.map((s) => {
                          const free = s.status === "available";
                          return (
                            <button
                              key={s.key}
                              type="button"
                              disabled={!free}
                              onClick={() => (setSlot(s.key), reset())}
                              className={cx(
                                "rounded-lg border px-3 py-1.5 text-xs",
                                slot === s.key ? "border-indigo-700 bg-indigo-700 text-white" : "border-zinc-300 dark:border-zinc-700",
                                !free && "cursor-not-allowed line-through opacity-50",
                              )}
                            >
                              {(s.name && i18n(s.name)) || s.key} · {s.key}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
                {(model === "TEAM" || model === "VEHICLE") && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Label text="From (IST)">
                      <Input type="time" value={from} onChange={(e) => (setFrom(e.target.value), reset())} />
                    </Label>
                    <Label text="To (IST)">
                      <Input type="time" value={to} onChange={(e) => (setTo(e.target.value), reset())} />
                    </Label>
                  </div>
                )}
                <Label text="Notes for the vendor (optional)">
                  <Textarea rows={2} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} />
                </Label>
              </>
            )}
          </section>
        )}

        {quote && (
          <section className="rounded-xl border border-zinc-200 p-3 dark:border-zinc-800">
            {quote.lines.map((l, i) => (
              <div key={i} className="flex justify-between gap-2">
                <span className="text-zinc-600 dark:text-zinc-300">{l.name}{l.qty > 1 ? ` × ${l.qty}` : ""}</span>
                <span className="tabular-nums">{l.amount.formatted}</span>
              </div>
            ))}
            <div className="mt-2 flex justify-between border-t border-zinc-100 pt-2 font-semibold dark:border-zinc-800">
              <span>Total (incl. GST & fee)</span>
              <span className="tabular-nums">{quote.total.formatted}</span>
            </div>
            {quote.schedule[0] && (
              <div className="mt-1 text-xs text-zinc-500">
                Customer pays {quote.schedule[0].amount.formatted} {quote.schedule[0].kind === "ADVANCE" ? "advance" : ""} to confirm. Price held until {new Date(quote.expires_at).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}.
              </div>
            )}
          </section>
        )}

        <ErrorBox error={priceIt.error ? errorMessage(priceIt.error) : book.error ? errorMessage(book.error) : null} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          {quote ? (
            <Button disabled={book.isPending} onClick={() => book.mutate()}>
              <Check className="size-4" aria-hidden /> {book.isPending ? "Booking…" : "Create booking"}
            </Button>
          ) : (
            <Button disabled={!canQuote || priceIt.isPending} onClick={() => priceIt.mutate()}>
              {priceIt.isPending ? "Checking…" : "Check price & availability"}
            </Button>
          )}
        </div>
        <p className="text-xs text-zinc-500">The booking follows the listing&apos;s normal rules: request listings wait for the vendor (you can accept it from the list), instant listings go straight to awaiting payment. The customer pays from their app.</p>
      </div>
    </Dialog>
  );
}

function addDay(d: string) {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + 1);
  return x.toISOString().slice(0, 10);
}

function Picked({ title, sub, onChange }: { title: string; sub: string; onChange: () => void }) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-lg border border-indigo-200 bg-indigo-50/60 px-3 py-2 dark:border-indigo-900 dark:bg-indigo-950/40">
      <div className="min-w-0">
        <div className="truncate font-medium">{title}</div>
        <div className="truncate text-xs text-zinc-500">{sub}</div>
      </div>
      <button className="text-xs font-medium text-indigo-700 hover:underline dark:text-indigo-300" onClick={onChange}>
        Change
      </button>
    </div>
  );
}

function Picker({ value, onChange, placeholder, loading, items }: { value: string; onChange: (v: string) => void; placeholder: string; loading: boolean; items: { id: string; title: string; sub: string; pick: () => void }[] }) {
  return (
    <div className="space-y-1.5">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-zinc-400" aria-hidden />
        <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="pl-9" />
      </div>
      <ul className="max-h-44 overflow-y-auto rounded-lg border border-zinc-200 dark:border-zinc-800">
        {items.length === 0 && <li className="px-3 py-2 text-zinc-500">{loading ? "Searching…" : "No matches"}</li>}
        {items.map((it) => (
          <li key={it.id}>
            <button type="button" onClick={it.pick} className="w-full px-3 py-2 text-left hover:bg-zinc-50 dark:hover:bg-zinc-800">
              <div className="font-medium">{it.title}</div>
              <div className="text-xs text-zinc-500">{it.sub}</div>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
