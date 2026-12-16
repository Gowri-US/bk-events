import { useQuery } from "@tanstack/react-query";
import { get } from "./api";

export type CategoryNode = { id: string; slug: string; name: string | null; children?: CategoryNode[] };
export type City = { id: string; slug: string; name: string | null; state: string };

/** Public catalog lookups (active categories tree, cities) for pickers and labels. */
export const useCategories = () => useQuery({ queryKey: ["catalog", "categories"], queryFn: async () => (await get<{ data: CategoryNode[] }>("/categories")).data, staleTime: 10 * 60_000 });
export const useCities = () => useQuery({ queryKey: ["catalog", "cities"], queryFn: async () => (await get<{ data: City[] }>("/cities")).data, staleTime: 10 * 60_000 });

export function flattenCategories(tree: CategoryNode[] = []): { id: string; label: string; depth: number }[] {
  return tree.flatMap((c) => [{ id: c.id, label: c.name ?? c.slug, depth: 0 }, ...(c.children ?? []).map((k) => ({ id: k.id, label: k.name ?? k.slug, depth: 1 }))]);
}
