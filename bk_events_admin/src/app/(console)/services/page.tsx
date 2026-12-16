"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Plus, Star } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { VisibilityNote } from "@/components/billing/vendor-billing";
import { RequirePerm } from "@/components/require-perm";
import { Card, Empty, ErrorBox, Label, Loading, PageHeader, Pager, Select, StatusBadge, Table, Td } from "@/components/ui";
import { get, type Money, type Page } from "@/lib/api";
import { useAcceptedVendors, vendorOptions } from "@/lib/billing";
import { ago, date, i18n, cap } from "@/lib/format";

type ServiceRow = {
  id: string;
  title: Record<string, string> | string;
  status: string;
  category: string;
  vendor: { id: string; name: string; status: string };
  price_from: Money | null;
  is_featured: boolean;
  featured_until: string | null;
  rating: { avg: number; count: number };
  counts: { bookings: number; media: number; packages: number };
  waiting_since: string;
};

const STATUSES = ["", "PENDING_REVIEW", "PUBLISHED", "INACTIVE", "REJECTED", "DRAFT", "REMOVED"];

export default function ServicesPage() {
  return (
    <RequirePerm perm="service:moderate">
      <Suspense fallback={<Loading />}>
        <ServiceList />
      </Suspense>
    </RequirePerm>
  );
}

function ServiceList() {
  const [status, setStatus] = useState("");
  const router = useRouter();
  // In the URL, so Back returns to the same vendor.
  const vendor = useSearchParams().get("vendor") ?? "";
  const vendors = useAcceptedVendors();
  const [page, setPage] = useState(1);
  const { data, error, isLoading } = useQuery({
    queryKey: ["services", vendor, status, page],
    queryFn: () => get<Page<ServiceRow>>("/admin/services", { vendor_id: vendor, status, page, page_size: 20 }),
    placeholderData: keepPreviousData,
  });
  const queue = status === "PENDING_REVIEW";

  return (
    <>
      <PageHeader
        title="Listings"
        sub={queue ? "Review queue — oldest first. Approving a vendor's first listing can make the vendor live." : undefined}
        actions={
          <Link href={`/services/new${vendor ? `?vendor=${vendor}` : ""}`} className="inline-flex items-center gap-2 rounded-lg bg-indigo-700 px-3.5 py-2 text-sm font-medium text-white shadow-sm hover:bg-indigo-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500 dark:bg-indigo-600">
            <Plus className="size-4" aria-hidden /> Add product
          </Link>
        }
      />
      <Card className="mb-4">
        <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
          <div className="w-full max-w-sm">
            <Label text="Vendor">
              <Select options={vendorOptions(vendors.data, "All vendors")} value={vendor} onChange={(e) => (router.replace(e.target.value ? `/services?vendor=${e.target.value}` : "/services", { scroll: false }), setPage(1))} />
            </Label>
          </div>
          {vendor && <div className="pb-2"><VisibilityNote vendorId={vendor} /></div>}
        </div>
        <ErrorBox error={vendors.error} />
      </Card>
      <Card>
        <div className="mb-3 flex flex-wrap gap-2">
          <Select aria-label="Status" className="w-48" options={STATUSES} value={status} onChange={(e) => (setStatus(e.target.value), setPage(1))} />
        </div>
        <ErrorBox error={error} />
        {isLoading ? (
          <Loading />
        ) : !data?.data.length ? (
          <Empty text={queue ? "Review queue is clear" : vendor ? "This vendor has no products here yet. Use “Add product” to add one." : "No listings match"} />
        ) : (
          <>
            <Table head={["Listing", "Category", "Vendor", "From", "Content", queue ? "Waiting" : "Updated", "Status"]}>
              {data.data.map((s) => (
                <tr key={s.id} className="hover:bg-zinc-50 dark:hover:bg-zinc-800/50">
                  <Td>
                    <Link href={`/services/${s.id}`} className="font-medium text-indigo-700 hover:underline dark:text-indigo-400">{i18n(s.title)}</Link>
                    {s.is_featured && (
                      <div className="inline-flex items-center gap-1 text-xs text-amber-700 dark:text-amber-400">
                        <Star className="size-3" aria-hidden /> Featured{s.featured_until && ` until ${date(s.featured_until)}`}
                      </div>
                    )}
                  </Td>
                  <Td>{cap(s.category)}</Td>
                  <Td>
                    <Link href={`/vendors/${s.vendor.id}`} className="hover:underline">{s.vendor.name}</Link>
                    {s.vendor.status !== "ACTIVE" && <div className="mt-1"><StatusBadge status={s.vendor.status} /></div>}
                  </Td>
                  <Td className="tabular-nums">{s.price_from?.formatted ?? "—"}</Td>
                  <Td className="text-xs text-zinc-600 dark:text-zinc-400">
                    {s.counts.packages} pkg · {s.counts.media} media
                    {s.rating.count > 0 && <div>★ {s.rating.avg.toFixed(1)} ({s.rating.count})</div>}
                  </Td>
                  <Td className="whitespace-nowrap">{queue ? ago(s.waiting_since) : date(s.waiting_since)}</Td>
                  <Td><StatusBadge status={s.status} /></Td>
                </tr>
              ))}
            </Table>
            <Pager page={data.page.page} pageSize={data.page.page_size} total={data.page.total} onPage={setPage} />
          </>
        )}
      </Card>
    </>
  );
}
