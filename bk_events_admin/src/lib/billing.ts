import { useQuery } from "@tanstack/react-query";
import { get, type Money, type Page } from "./api";

export type AcceptedVendor = { id: string; business_name: string; status: string; billing_mode: "COMMISSION" | "SUBSCRIPTION" };
export type Plan = { id: string; name: string | null; price: Money; interval: "MONTHLY" | "QUARTERLY" | "YEARLY"; commission_bps: number; features: string[]; active_vendors: number; is_active: boolean };
export type Subscription = {
  id: string;
  vendor: { id: string; name: string; status: string };
  plan: { id: string; name: string | null; interval: Plan["interval"] };
  status: "PENDING_PAYMENT" | "ACTIVE" | "EXPIRED" | "CANCELLED";
  amount: Money;
  method: "ONLINE" | "CASH";
  reference: string | null;
  paid_at: string | null;
  starts_at: string | null;
  ends_at: string | null;
  created_at: string;
};
export type VendorBillingInfo = {
  mode: "COMMISSION" | "SUBSCRIPTION";
  visible_to_customers: boolean;
  hidden_because: string[];
  current: Subscription | null;
  paid_until: string | null;
  expired_at: string | null;
  pending: Subscription | null;
};
export type PlatformSettings = { online_payments: boolean; razorpay: { configured: boolean; webhook_configured: boolean; mode: "LIVE" | "TEST" | null } };

/** Accepted vendors (approved or live), A to Z, for every vendor dropdown. */
export const useAcceptedVendors = () =>
  useQuery({
    queryKey: ["vendors", "accepted"],
    queryFn: async () => {
      const all: AcceptedVendor[] = [];
      for (let page = 1; ; page++) {
        const r = await get<Page<AcceptedVendor>>("/admin/vendors", { tab: "accepted", page, page_size: 100 });
        all.push(...r.data);
        if (!r.data.length || all.length >= r.page.total) break;
      }
      return all.sort((a, b) => a.business_name.localeCompare(b.business_name));
    },
    staleTime: 60_000,
  });

export const vendorOptions = (vendors: AcceptedVendor[] | undefined, first: string) => [
  { value: "", label: first },
  ...(vendors ?? []).map((v) => ({ value: v.id, label: v.business_name })),
];

export const usePlans = () => useQuery({ queryKey: ["billing", "plans"], queryFn: async () => (await get<{ data: Plan[] }>("/admin/billing/plans")).data });

export const useVendorBilling = (vendorId: string) => useQuery({ queryKey: ["billing", "vendor", vendorId], queryFn: () => get<VendorBillingInfo>(`/admin/billing/vendors/${vendorId}`), enabled: !!vendorId });

export const perInterval = (i: Plan["interval"]) => (i === "YEARLY" ? "year" : i === "QUARTERLY" ? "3 months" : "month");

const HIDDEN: Record<string, string> = {
  subscription_expired: "The subscription has expired",
  subscription_unpaid: "The subscription is not paid yet",
  not_accepted: "The vendor is not accepted",
  no_published_listing: "No published listing yet",
  bank_not_verified: "The vendor’s bank account is not verified yet",
};
export const hiddenReason = (key: string) => HIDDEN[key] ?? key;
