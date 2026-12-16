"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button, Dialog, ErrorBox, Input, Label } from "@/components/ui";
import { errorMessage, post } from "@/lib/api";

/** Confirms that money was received (subscription or commission). */
export function MarkPaidDialog({ title, text, path, body, onClose }: { title: string; text: string; path: string; body?: Record<string, unknown>; onClose: () => void }) {
  const qc = useQueryClient();
  const [reference, setReference] = useState("");
  const [key] = useState(() => crypto.randomUUID());
  const m = useMutation({
    mutationFn: () => post(path, { ...body, ...(reference.trim() && { reference: reference.trim() }) }, key),
    onSuccess: () => (qc.invalidateQueries({ queryKey: ["billing"] }), qc.invalidateQueries({ queryKey: ["payments"] }), onClose()),
  });
  return (
    <Dialog open title={title} onClose={onClose}>
      <div className="space-y-4">
        <p className="text-sm text-zinc-600 dark:text-zinc-400">{text}</p>
        <Label text="Receipt or transaction number (optional)"><Input value={reference} maxLength={80} onChange={(e) => setReference(e.target.value)} /></Label>
        <ErrorBox error={m.error ? errorMessage(m.error) : null} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Close</Button>
          <Button variant="success" disabled={m.isPending} onClick={() => m.mutate()}>{m.isPending ? "Saving…" : "Set as paid"}</Button>
        </div>
      </div>
    </Dialog>
  );
}
