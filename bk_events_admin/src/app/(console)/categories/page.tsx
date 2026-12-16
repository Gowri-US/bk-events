"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useState } from "react";
import { Attributes } from "@/components/categories/attributes";
import { CapacityRanges } from "@/components/categories/capacity-ranges";
import { CategoryForm } from "@/components/categories/category-form";
import type { Category } from "@/components/categories/types";
import { RequirePerm } from "@/components/require-perm";
import { Button, Card, cx, Empty, ErrorBox, Loading, PageHeader, StatusBadge } from "@/components/ui";
import { api, errorMessage, get } from "@/lib/api";
import { humanize } from "@/lib/format";

type Mode = { kind: "edit"; id: string } | { kind: "new"; parentId: string | null } | null;
const TABS = ["Details", "Fields", "Capacity ranges"] as const;

export default function CategoriesPage() {
  return (
    <RequirePerm perm="category:write">
      <Categories />
    </RequirePerm>
  );
}

function Categories() {
  const qc = useQueryClient();
  const [mode, setMode] = useState<Mode>(null);
  const [tab, setTab] = useState<(typeof TABS)[number]>("Details");
  const { data, error, isLoading } = useQuery({ queryKey: ["admin-categories"], queryFn: async () => (await get<{ data: Category[] }>("/admin/categories")).data });
  const remove = useMutation({
    mutationFn: (id: string) => api("DELETE", `/admin/categories/${id}`),
    onSuccess: () => (setMode(null), qc.invalidateQueries({ queryKey: ["admin-categories"] }), qc.invalidateQueries({ queryKey: ["catalog"] })),
  });

  const all = data ?? [];
  const roots = all.filter((c) => !c.parent_id);
  const childrenOf = (id: string) => all.filter((c) => c.parent_id === id);
  const selected = mode?.kind === "edit" ? all.find((c) => c.id === mode.id) ?? null : null;
  const parentFor = mode?.kind === "new" ? (all.find((c) => c.id === mode.parentId) ?? null) : selected?.parent_id ? (all.find((c) => c.id === selected.parent_id) ?? null) : null;
  const [confirmDelete, setConfirmDelete] = useState(false);

  const pick = (id: string) => (setMode({ kind: "edit", id }), setTab("Details"), setConfirmDelete(false), remove.reset());


  return (
    <>
      <PageHeader
        title="Categories"
        sub="Everything category-specific (booking behaviour, fields, filters, KYC, tax) is configured here — nothing is hard-coded in the apps."
        actions={<Button onClick={() => setMode({ kind: "new", parentId: null })}><Plus className="size-4" aria-hidden /> New category</Button>}
      />
      <ErrorBox error={error} />
      {isLoading ? (
        <Loading />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[16rem_1fr]">
          <Card title="Tree" actions={<span className="text-xs text-zinc-500">live listings</span>}>
            {roots.length ? (
              <nav className="space-y-0.5">
                {roots.map((r) => (
                  <div key={r.id}>
                    <Row c={r} depth={0} selectedId={selected?.id} onPick={pick} />
                    {childrenOf(r.id).map((k) => <Row key={k.id} c={k} depth={1} selectedId={selected?.id} onPick={pick} />)}
                  </div>
                ))}
              </nav>
            ) : (
              <Empty text="No categories yet" />
            )}
          </Card>

          <div className="min-w-0">
            {mode?.kind === "new" ? (
              <Card title={parentFor ? `New subcategory of ${parentFor.name.en}` : "New main category"}>
                <CategoryForm key={`new-${mode.parentId}`} category={null} parent={parentFor} onSaved={(id) => pick(id)} onCancel={() => setMode(null)} />
              </Card>
            ) : selected ? (
              <Card
                title={
                  <span className="inline-flex flex-wrap items-center gap-2">
                    {parentFor && <span className="font-normal text-zinc-500">{parentFor.name.en} /</span>} {selected.name.en}
                    {!selected.is_active && <StatusBadge status="INACTIVE" />}
                    <span className="text-xs font-normal text-zinc-500">{humanize(selected.booking_model)} · {selected.counts.services} live · {selected.counts.attributes} fields</span>
                  </span>
                }
                actions={
                  <div className="flex gap-2">
                    {!selected.parent_id && <Button variant="secondary" className="px-2 py-1 text-xs" onClick={() => setMode({ kind: "new", parentId: selected.id })}>Add subcategory</Button>}
                    {confirmDelete ? (
                      <>
                        <Button variant="danger" className="px-2 py-1 text-xs" disabled={remove.isPending} onClick={() => remove.mutate(selected.id)}>Delete</Button>
                        <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => setConfirmDelete(false)}>Keep</Button>
                      </>
                    ) : (
                      <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => setConfirmDelete(true)}>Delete…</Button>
                    )}
                  </div>
                }
              >
                {confirmDelete && <p className="mb-3 text-sm text-zinc-600 dark:text-zinc-400">Only possible with no listings and no subcategories. Prefer unticking “Active” to hide it.</p>}
                <ErrorBox error={remove.error ? errorMessage(remove.error) : null} />
                <div role="tablist" className="mb-4 flex gap-1 border-b border-zinc-200 dark:border-zinc-800">
                  {TABS.map((t) => (
                    <button
                      key={t}
                      role="tab"
                      aria-selected={tab === t}
                      onClick={() => setTab(t)}
                      className={cx("-mb-px border-b-2 px-3 py-2 text-sm", tab === t ? "border-indigo-600 font-medium text-indigo-700 dark:text-indigo-400" : "border-transparent text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200")}
                    >
                      {t}
                    </button>
                  ))}
                </div>
                {tab === "Details" && <CategoryForm key={selected.id} category={selected} parent={parentFor} onSaved={() => undefined} />}
                {tab === "Fields" && <Attributes category={selected} />}
                {tab === "Capacity ranges" && <CapacityRanges category={selected} />}
              </Card>
            ) : (
              <Card><Empty text="Pick a category on the left, or create one." /></Card>
            )}
          </div>
        </div>
      )}
    </>
  );
}

function Row({ c, depth, selectedId, onPick }: { c: Category; depth: number; selectedId?: string; onPick: (id: string) => void }) {
  return (
    <button
      onClick={() => onPick(c.id)}
      className={cx(
        "flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800",
        depth > 0 && "pl-6",
        selectedId === c.id && "bg-indigo-50 font-medium dark:bg-indigo-950",
        !c.is_active && "text-zinc-400",
      )}
    >
      <span className="truncate">{c.name.en}</span>
      <span className="shrink-0 text-xs text-zinc-500">{c.counts.services}</span>
    </button>
  );
}
