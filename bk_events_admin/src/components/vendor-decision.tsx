"use client";

import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { Button, Dialog, ErrorBox, Label, Textarea } from "@/components/ui";
import { errorMessage, post } from "@/lib/api";
import { humanize } from "@/lib/format";

export type Review = { status: "APPROVED" | "REJECTED"; note?: string };

/** What the accept/reject decision needs from GET /admin/vendors/:id. */
export type DecisionVendor = {
  id: string;
  business_name: string;
  status: string;
  documents: { id: string; doc_type: string; status: string }[];
  unapproved_required_docs: string[];
  bank_accounts: unknown[];
};

/**
 * One-click decision on a new sign-up. Accept = start review + approve (marks uploaded KYC documents approved and
 * approves the requested categories). Reject sends the reason to the vendor so they can fix and resubmit.
 */
export function QuickDecisionDialog({ vendor, reviews = {}, decision, onClose, onDone }: { vendor: DecisionVendor; reviews?: Record<string, Review>; decision: "ACCEPT" | "REJECT"; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const accept = decision === "ACCEPT";
  const pendingDocs = vendor.documents.filter((d) => d.status === "PENDING");
  // Required KYC still missing after approving what was uploaded → accepting needs an explicit, audited override.
  const missingDocs = vendor.unapproved_required_docs.filter((t) => !pendingDocs.some((d) => d.doc_type === t));
  const noBank = vendor.bank_accounts.length === 0;
  const gaps = [...missingDocs.map(humanize), ...(noBank ? ["bank account"] : [])];
  const [override, setOverride] = useState(false);
  const needsOverride = accept && gaps.length > 0;
  const m = useMutation({
    mutationFn: async () => {
      if (vendor.status !== "UNDER_REVIEW") await post(`/admin/vendors/${vendor.id}/verification`, { action: "START_REVIEW", note: "Reviewed from the sign-up queue" });
      if (accept) {
        await post(`/admin/vendors/${vendor.id}/verification`, {
          action: "APPROVE",
          // Documents marked in the table keep the reviewer's verdict; the rest of the uploads are approved.
          ...(pendingDocs.length && { document_reviews: pendingDocs.map((d) => ({ document_id: d.id, status: reviews[d.id]?.status ?? ("APPROVED" as const), ...(reviews[d.id]?.note?.trim() && { note: reviews[d.id]!.note!.trim() }) })) }),
          ...(reason.trim() && { note: reason.trim() }),
          ...(needsOverride && { override_kyc: true }),
        });
      } else {
        const marked = Object.entries(reviews).map(([document_id, r]) => ({ document_id, status: r.status, ...(r.note?.trim() && { note: r.note.trim() }) }));
        await post(`/admin/vendors/${vendor.id}/verification`, { action: "REJECT", note: reason.trim(), field_issues: [{ field: "application", issue: reason.trim() }], ...(marked.length && { document_reviews: marked }) });
      }
    },
    onSuccess: onDone,
  });
  return (
    <Dialog open title={`${accept ? "Accept" : "Reject"} ${vendor.business_name}?`} onClose={onClose}>
      <div className="space-y-4 text-sm">
        <p className="text-zinc-600 dark:text-zinc-300">
          {accept
            ? `The vendor can start listing services in the vendor app. ${pendingDocs.length} uploaded document(s) will be marked approved.`
            : "The vendor sees your reason in the app and can fix their details and resubmit."}
        </p>
        {needsOverride && (
          <label className="flex gap-2 rounded-lg bg-amber-50 p-3 text-amber-900 dark:bg-amber-950 dark:text-amber-200">
            <input type="checkbox" className="mt-0.5" checked={override} onChange={(e) => setOverride(e.target.checked)} />
            <span>
              Not provided yet: <b>{gaps.join(", ")}</b>. Accept anyway — recorded in the audit log. The vendor can sign in and list services, but stays hidden from customers and gets no payouts until a bank account is verified.
            </span>
          </label>
        )}
        <Label text={accept ? (needsOverride ? "Reason for accepting without documents (required)" : "Note (optional)") : "Reason (shown to the vendor)"}>
          <Textarea rows={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Label>
        <ErrorBox error={m.error ? `${errorMessage(m.error)} The vendor is now Under review — finish from the document list below.` : null} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={m.isError ? onDone : onClose}>
            {m.isError ? "Close" : "Cancel"}
          </Button>
          <Button variant={accept ? "primary" : "danger"} disabled={m.isPending || m.isError || (!accept && reason.trim().length < 3) || (needsOverride && (!override || reason.trim().length < 3))} onClick={() => m.mutate()}>
            {m.isPending ? "Saving…" : accept ? "Accept vendor" : "Reject vendor"}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
