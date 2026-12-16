"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { CommissionLog } from "@/components/billing/commission-log";
import { CommissionRules } from "@/components/billing/commission-rules";
import { Subscriptions } from "@/components/billing/subscriptions";
import { RequirePerm } from "@/components/require-perm";
import { cx, Loading, PageHeader } from "@/components/ui";

const VIEWS = [
  { key: "commission", label: "Commission" },
  { key: "subscription", label: "Subscription" },
] as const;

export default function BillingPage() {
  return (
    <RequirePerm perm="commission:write">
      <Suspense fallback={<Loading />}>
        <Billing />
      </Suspense>
    </RequirePerm>
  );
}

/** View and vendor live in the URL, so links from a vendor's page open on that vendor. */
function Billing() {
  const params = useSearchParams();
  const router = useRouter();
  const view = params.get("view") === "subscription" ? "subscription" : "commission";
  const vendor = params.get("vendor") ?? "";
  const go = (v: string, id: string) => router.replace(`/commissions?view=${v}${id ? `&vendor=${id}` : ""}`, { scroll: false });

  return (
    <>
      <PageHeader title="Commission / Subscription" sub="Each vendor pays either a commission per booking or a subscription. When a subscription expires, the vendor disappears from the customer app until it is paid." />
      <div role="tablist" aria-label="Billing type" className="mb-5 inline-flex rounded-xl bg-zinc-200/70 p-1 dark:bg-zinc-800">
        {VIEWS.map((v) => (
          <button
            key={v.key}
            role="tab"
            aria-selected={view === v.key}
            onClick={() => go(v.key, vendor)}
            className={cx(
              "rounded-lg px-5 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-indigo-500",
              view === v.key ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-950 dark:text-zinc-50" : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100",
            )}
          >
            {v.label}
          </button>
        ))}
      </div>
      {view === "commission" ? (
        <div className="space-y-5">
          <CommissionLog vendor={vendor} onVendor={(id) => go(view, id)} />
          <CommissionRules />
        </div>
      ) : (
        <Subscriptions vendor={vendor} onVendor={(id) => go(view, id)} />
      )}
    </>
  );
}
