"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { Button, ErrorBox } from "@/components/ui";
import { errorMessage, patch } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { hiddenReason, useVendorBilling } from "@/lib/billing";
import { date } from "@/lib/format";

/** Says whether customers can see this vendor, and if not, exactly why. */
export function VisibilityNote({ vendorId }: { vendorId: string }) {
  const { data } = useVendorBilling(vendorId);
  if (!data) return null;
  if (data.visible_to_customers) return <p className="text-sm text-emerald-700 dark:text-emerald-400">Customers can see this vendor in the app.</p>;
  return (
    <p className="text-sm text-amber-800 dark:text-amber-300">
      Not shown in the customer app. {data.hidden_because.length ? `${data.hidden_because.map(hiddenReason).join(". ")}.` : "The vendor is not live yet."}
    </p>
  );
}

/** Vendor page: commission or subscription, until when it is paid, and switching back to commission. */
export function VendorBilling({ vendorId }: { vendorId: string }) {
  const qc = useQueryClient();
  const { can } = useAuth();
  const { data, error } = useVendorBilling(vendorId);
  const m = useMutation({
    mutationFn: () => patch(`/admin/billing/vendors/${vendorId}`, { mode: "COMMISSION" }),
    onSuccess: () => qc.invalidateQueries(),
  });
  if (error) return <ErrorBox error={error} />;
  if (!data) return <span className="text-zinc-400">Loading…</span>;
  const onPlan = data.mode === "SUBSCRIPTION";
  return (
    <div className="space-y-1.5">
      <div>
        {!onPlan
          ? "On commission"
          : data.current
            ? `${data.current.plan.name} subscription, paid until ${date(data.paid_until)}`
            : data.expired_at
              ? `Subscription expired on ${date(data.expired_at)}`
              : "Subscription not paid yet"}
      </div>
      <VisibilityNote vendorId={vendorId} />
      {can("commission:write") && (
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <Link href={`/commissions?view=subscription&vendor=${vendorId}`} className="text-indigo-700 hover:underline dark:text-indigo-400">{onPlan ? "Subscriptions" : "Add a subscription"}</Link>
          {onPlan && (
            <Button variant="secondary" className="px-2 py-1 text-xs" disabled={m.isPending} onClick={() => confirm("Move this vendor to commission? New bookings will be charged commission. Days left on a paid plan are not refunded.") && m.mutate()}>
              Move to commission
            </Button>
          )}
        </div>
      )}
      <ErrorBox error={m.error ? errorMessage(m.error) : null} />
    </div>
  );
}
