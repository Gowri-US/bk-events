"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RequirePerm } from "@/components/require-perm";
import { Card, cx, ErrorBox, Loading, PageHeader } from "@/components/ui";
import { errorMessage, get, patch } from "@/lib/api";
import type { PlatformSettings } from "@/lib/billing";

export default function SettingsPage() {
  return (
    <RequirePerm perm="settings:write">
      <Settings />
    </RequirePerm>
  );
}

function Settings() {
  const qc = useQueryClient();
  const { data, error } = useQuery({ queryKey: ["settings"], queryFn: () => get<PlatformSettings>("/admin/settings") });
  const m = useMutation({
    mutationFn: (online_payments: boolean) => patch<PlatformSettings>("/admin/settings", { online_payments }),
    onSuccess: (s) => qc.setQueryData(["settings"], s),
  });
  if (!data) return error ? <ErrorBox error={error} /> : <Loading />;
  const on = data.online_payments;
  const { configured, webhook_configured, mode } = data.razorpay;

  return (
    <>
      <PageHeader title="Settings" />
      <Card className="max-w-2xl">
        <div className="flex items-start justify-between gap-6">
          <div>
            <h2 id="online-label" className="font-semibold">Online payment</h2>
            <p id="online-help" className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
              {on
                ? "Customers pay through Razorpay. A booking is confirmed when the payment succeeds."
                : "No payment in the app. A booking is confirmed when the vendor accepts it, and the customer pays the vendor directly. The convenience fee is not charged."}
            </p>
          </div>
          <button
            role="switch"
            aria-checked={on}
            aria-labelledby="online-label"
            aria-describedby="online-help"
            disabled={m.isPending || (!on && !configured)}
            onClick={() => m.mutate(!on)}
            className={cx("relative h-7 w-12 shrink-0 rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500 disabled:cursor-not-allowed disabled:opacity-50", on ? "bg-emerald-600" : "bg-zinc-300 dark:bg-zinc-700")}
          >
            <span className={cx("absolute top-1 left-1 size-5 rounded-full bg-white shadow transition-transform", on && "translate-x-5")} />
          </button>
        </div>
        <ErrorBox error={m.error ? errorMessage(m.error) : null} />
        <div className="mt-5 border-t border-zinc-200 pt-4 text-sm dark:border-zinc-800">
          {configured ? (
            <p>
              Razorpay is connected with {mode === "LIVE" ? "live" : "test"} keys.
              {!webhook_configured && " Add RAZORPAY_WEBHOOK_SECRET to the server too, so payments are confirmed even if a customer closes the app."}
            </p>
          ) : (
            <>
              <p className="font-medium">To switch this on, connect Razorpay first:</p>
              <ol className="mt-2 list-decimal space-y-1 pl-5 text-zinc-600 dark:text-zinc-400">
                <li>In the Razorpay dashboard, open Account &amp; Settings, then API Keys, and generate a key.</li>
                <li>Put it in <code>bk_events_backend/api/.env</code> as <code>RAZORPAY_KEY_ID</code> and <code>RAZORPAY_KEY_SECRET</code>.</li>
                <li>Add a webhook for <code>/api/v1/webhooks/razorpay</code> and save its secret as <code>RAZORPAY_WEBHOOK_SECRET</code>.</li>
                <li>Restart the API and reload this page.</li>
              </ol>
            </>
          )}
          <p className="mt-3 text-zinc-500">Bookings keep the payment type they were made with. Changing this affects new bookings only.</p>
        </div>
      </Card>
    </>
  );
}
