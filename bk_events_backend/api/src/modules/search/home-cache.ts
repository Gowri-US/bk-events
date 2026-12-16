/** Cached home screens (5 min). Shared so a change in who is visible (billing, banners) can drop them at once. */
export const homeCache = new Map<string, { at: number; value: unknown }>();

export function clearHomeCache(): void {
  homeCache.clear();
}
