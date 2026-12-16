"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { Button, Empty, ErrorBox, Input, Table, Td } from "@/components/ui";
import { api, errorMessage, post } from "@/lib/api";
import type { CapacityRange, Category } from "./types";

/** Guest-count buckets shown as a search filter for this category (e.g. "Up to 100", "100–300"). */
export function CapacityRanges({ category }: { category: Category }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ en: "", ml: "", min: "", max: "" });
  const done = () => qc.invalidateQueries({ queryKey: ["admin-categories"] });
  const base = `/admin/categories/${category.id}/capacity-ranges`;

  const add = useMutation({
    mutationFn: () =>
      post(base, {
        label: { en: f.en.trim(), ...(f.ml.trim() && { ml: f.ml.trim() }) },
        min_guests: Number(f.min),
        max_guests: f.max ? Number(f.max) : null,
        sort: category.capacity_ranges.length,
      }),
    onSuccess: () => (setF({ en: "", ml: "", min: "", max: "" }), done()),
  });
  const remove = useMutation({ mutationFn: (r: CapacityRange) => api("DELETE", `${base}/${r.id}`), onSuccess: done });

  const min = Number(f.min);
  const valid = f.en.trim() && min >= 1 && (!f.max || Number(f.max) > min);

  return (
    <div className="space-y-3 text-sm">
      <p className="text-zinc-500">Guest-count buckets customers pick in search. Leave max empty for “and above”.</p>
      {category.capacity_ranges.length ? (
        <Table head={["Label", "Guests", ""]}>
          {category.capacity_ranges.map((r) => (
            <tr key={r.id}>
              <Td>{r.label.en}{r.label.ml && <span className="text-zinc-500"> · {r.label.ml}</span>}</Td>
              <Td className="tabular-nums">{r.min_guests}{r.max_guests ? `–${r.max_guests}` : "+"}</Td>
              <Td>
                <Button variant="ghost" aria-label={`Delete ${r.label.en}`} className="px-2 py-1" disabled={remove.isPending} onClick={() => remove.mutate(r)}><Trash2 className="size-4" /></Button>
              </Td>
            </tr>
          ))}
        </Table>
      ) : (
        <Empty text="No capacity ranges" />
      )}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_1fr_6rem_6rem_auto]">
        <Input placeholder="Label (English)" value={f.en} maxLength={40} onChange={(e) => setF((s) => ({ ...s, en: e.target.value }))} />
        <Input placeholder="Malayalam" value={f.ml} maxLength={40} onChange={(e) => setF((s) => ({ ...s, ml: e.target.value }))} />
        <Input type="number" min={1} placeholder="Min" value={f.min} onChange={(e) => setF((s) => ({ ...s, min: e.target.value }))} />
        <Input type="number" min={2} placeholder="Max" value={f.max} onChange={(e) => setF((s) => ({ ...s, max: e.target.value }))} />
        <Button disabled={!valid || add.isPending} onClick={() => add.mutate()}>Add</Button>
      </div>
      <ErrorBox error={add.error || remove.error ? errorMessage(add.error ?? remove.error) : null} />
    </div>
  );
}
