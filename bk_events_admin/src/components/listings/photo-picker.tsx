"use client";

import { ImagePlus, X } from "lucide-react";
import { useRef, useState } from "react";
import { ErrorBox } from "@/components/ui";
import { errorMessage, uploadImage } from "@/lib/api";

export type Photo = { media_id: string; url: string | null };

/** Uploads listing photos one after another; the first one is the cover. */
export function PhotoPicker({ photos, onChange, max = 30 }: { photos: Photo[]; onChange: (p: Photo[]) => void; max?: number }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function add(files: File[]) {
    setError(null);
    let next = photos;
    try {
      for (const [i, file] of files.slice(0, max - photos.length).entries()) {
        setBusy(`Uploading ${i + 1} of ${files.length}`);
        next = [...next, await uploadImage("/admin/media/service-image", file)];
        onChange(next);
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-3">
        {photos.map((p, i) => (
          <div key={p.media_id} className="relative size-24 overflow-hidden rounded-xl border border-zinc-200 dark:border-zinc-700">
            {/* eslint-disable-next-line @next/next/no-img-element -- storage host is only known at runtime */}
            {p.url && <img src={p.url} alt={`Photo ${i + 1}`} className="size-full object-cover" />}
            {i === 0 && <span className="absolute bottom-0 left-0 bg-black/60 px-1.5 py-0.5 text-[11px] text-white">Cover</span>}
            <button type="button" aria-label={`Remove photo ${i + 1}`} className="absolute top-1 right-1 rounded-full bg-black/60 p-1 text-white hover:bg-black/80" onClick={() => onChange(photos.filter((x) => x !== p))}>
              <X className="size-3.5" aria-hidden />
            </button>
          </div>
        ))}
        {photos.length < max && (
          <button type="button" disabled={!!busy} onClick={() => input.current?.click()} className="grid size-24 place-items-center rounded-xl border border-dashed border-zinc-400 text-center text-xs text-zinc-600 hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-indigo-500 disabled:opacity-50 dark:text-zinc-300 dark:hover:bg-zinc-800">
            <span><ImagePlus className="mx-auto mb-1 size-5" aria-hidden />{busy ?? "Add photos"}</span>
          </button>
        )}
      </div>
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={(e) => add([...(e.target.files ?? [])])} />
      <ErrorBox error={error} />
    </div>
  );
}
