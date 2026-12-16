"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button, Card, ErrorBox } from "@/components/ui";
import { errorMessage, post, type FieldIssue } from "@/lib/api";
import { PhotoPicker, type Photo } from "./photo-picker";

const MISSING: Record<string, string> = {
  media: "At least 3 photos",
  location: "The place on the map",
  description: "A description",
  packages: "A package with a price",
  resources: "What gets booked (hall, team, kitchen…)",
  cancellation_policy_id: "A cancellation policy",
  category_id: "The vendor is not approved for this category",
  vendor: "The vendor is not accepted yet",
};

export function MissingList({ missing }: { missing: FieldIssue[] }) {
  return (
    <div className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
      <p className="font-medium">Still missing before it can be published:</p>
      <ul className="mt-1 list-disc pl-5">
        {missing.map((m) => <li key={`${m.field}${m.issue}`}>{MISSING[m.field] ?? `${m.field.replace(/^.*attributes\.?/, "").replaceAll("_", " ") || "Details"}: ${m.issue}`}</li>)}
      </ul>
    </div>
  );
}

/** Draft listing: add photos and publish without waiting for the vendor. */
export function PublishPanel({ serviceId }: { serviceId: string }) {
  const qc = useQueryClient();
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [missing, setMissing] = useState<FieldIssue[]>([]);
  const m = useMutation({
    mutationFn: async () => {
      if (photos.length) {
        await post(`/admin/services/${serviceId}/photos`, { media_ids: photos.map((p) => p.media_id) });
        setPhotos([]);
      }
      return post<{ status: string; missing: FieldIssue[] }>(`/admin/services/${serviceId}/publish`);
    },
    onSuccess: (r) => setMissing(r.missing),
    onSettled: () => (qc.invalidateQueries({ queryKey: ["service", serviceId] }), qc.invalidateQueries({ queryKey: ["services"] })),
  });
  return (
    <Card title="Publish this listing" className="mb-4">
      <div className="space-y-3">
        <PhotoPicker photos={photos} onChange={setPhotos} />
        {missing.length > 0 && <MissingList missing={missing} />}
        <ErrorBox error={m.error ? errorMessage(m.error) : null} />
        <Button disabled={m.isPending} onClick={() => m.mutate()}>{m.isPending ? "Publishing…" : photos.length ? "Save photos and publish" : "Publish"}</Button>
      </div>
    </Card>
  );
}
