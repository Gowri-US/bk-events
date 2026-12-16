"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState, type ReactNode } from "react";
import { Button, Card, ErrorBox, Loading, Select } from "@/components/ui";
import { errorMessage, get, patch } from "@/lib/api";

export type PushSettings = {
  phone_push: boolean;
  instant_in_app: boolean;
  booking_reminders: boolean;
  booking_reminder_hour: number;
  subscription_reminders: boolean;
  subscription_reminder_hour: number;
  chat_messages: boolean;
  reviews: boolean;
  phone_push_configured: boolean;
  devices: number;
};

export const usePushSettings = () => useQuery({ queryKey: ["settings", "push"], queryFn: () => get<PushSettings>("/admin/settings/push") });

const HOURS = Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: `${h % 12 || 12}:00 ${h < 12 ? "am" : "pm"}` }));

export function PushSettingsForm() {
  const { data, error } = usePushSettings();
  if (!data) return error ? <ErrorBox error={error} /> : <Loading />;
  return <Form saved={data} />;
}

function Form({ saved }: { saved: PushSettings }) {
  const qc = useQueryClient();
  const [edits, setEdits] = useState<Partial<PushSettings>>({});
  const f = { ...saved, ...edits };
  const set = (patchOf: Partial<PushSettings>) => setEdits((e) => ({ ...e, ...patchOf }));
  const m = useMutation({
    mutationFn: () => patch<PushSettings>("/admin/settings/push", edits),
    onSuccess: (s) => (qc.setQueryData(["settings", "push"], s), setEdits({})),
  });
  const changed = Object.entries(edits).some(([k, v]) => saved[k as keyof PushSettings] !== v);

  return (
    <div className="max-w-3xl space-y-5">
      <PhoneStatus s={saved} />
      <Card title="Delivery">
        <div className="space-y-5">
          <Option checked={f.phone_push} onChange={(v) => set({ phone_push: v })} title="Phone push" help="Send automatic notifications to phones. Off: they only appear in the app's bell. Notifications you write yourself are sent from “Send”." />
          <Option checked={f.instant_in_app} onChange={(v) => set({ instant_in_app: v })} title="Instant in-app alerts" help="Open apps update the bell straight away." />
        </div>
      </Card>
      <Card title="Automatic notifications">
        <p className="-mt-1 mb-4 text-sm text-zinc-500">Times are India time. Booking and payment updates always go out, so nobody misses them.</p>
        <div className="space-y-5">
          <Option checked={f.booking_reminders} onChange={(v) => set({ booking_reminders: v })} title="Booking reminders" help="To the vendor, 2 days before, 1 day before and on the day of the event.">
            <Hour label="Booking reminder time" value={f.booking_reminder_hour} disabled={!f.booking_reminders} onChange={(h) => set({ booking_reminder_hour: h })} />
          </Option>
          <Option checked={f.subscription_reminders} onChange={(v) => set({ subscription_reminders: v })} title="Subscription ending" help="To the vendor, 3 days before the plan ends.">
            <Hour label="Subscription reminder time" value={f.subscription_reminder_hour} disabled={!f.subscription_reminders} onChange={(h) => set({ subscription_reminder_hour: h })} />
          </Option>
          <Option checked={f.chat_messages} onChange={(v) => set({ chat_messages: v })} title="Chat messages" help="When a customer or vendor gets a new message." />
          <Option checked={f.reviews} onChange={(v) => set({ reviews: v })} title="New reviews" help="When a customer reviews a vendor." />
        </div>
      </Card>
      <ErrorBox error={m.error ? errorMessage(m.error) : null} />
      <div className="flex items-center gap-3">
        <Button disabled={!changed || m.isPending} onClick={() => m.mutate()}>{m.isPending ? "Saving…" : "Save settings"}</Button>
        <span role="status" className="text-sm text-emerald-700 dark:text-emerald-400">{m.isSuccess && !changed ? "Saved" : ""}</span>
      </div>
    </div>
  );
}

/** Honest about whether phones can be reached at all. */
export function PhoneStatus({ s }: { s: PushSettings }) {
  if (s.phone_push_configured && s.devices > 0) return <p className="text-sm text-zinc-500">{s.devices} {s.devices === 1 ? "phone" : "phones"} connected for push.</p>;
  return (
    <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
      <p className="font-medium">{s.phone_push_configured ? "No phones are connected yet." : "Phone push is not connected yet."}</p>
      <p className="mt-1">
        {s.phone_push_configured
          ? "A phone connects when someone signs in to the app and allows notifications."
          : "Notifications appear in the apps' bell for now. To reach phones, connect a free Firebase project: see docs/22-push-setup.md."}
      </p>
    </div>
  );
}

function Option({ checked, onChange, title, help, children }: { checked: boolean; onChange: (v: boolean) => void; title: string; help: string; children?: ReactNode }) {
  const id = useId();
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <div className="flex min-w-0 flex-1 basis-72 gap-3">
        <input id={id} type="checkbox" className="mt-0.5 size-5 shrink-0 accent-indigo-700" checked={checked} aria-describedby={`${id}-help`} onChange={(e) => onChange(e.target.checked)} />
        <div>
          <label htmlFor={id} className="cursor-pointer font-medium">{title}</label>
          <p id={`${id}-help`} className="text-sm text-zinc-500">{help}</p>
        </div>
      </div>
      {children}
    </div>
  );
}

function Hour({ label, value, disabled, onChange }: { label: string; value: number; disabled: boolean; onChange: (h: number) => void }) {
  return <Select aria-label={label} className="w-36" options={HOURS} value={String(value)} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))} />;
}
