const IST = "Asia/Kolkata";

export function dateTime(v: string | Date | null | undefined): string {
  if (!v) return "—";
  return new Date(v).toLocaleString("en-IN", { timeZone: IST, day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function date(v: string | Date | null | undefined): string {
  if (!v) return "—";
  return new Date(v).toLocaleDateString("en-IN", { timeZone: IST, day: "2-digit", month: "short", year: "numeric" });
}

/** Paise → "₹1,234.50" (for raw minor values; API money objects already carry `formatted`). */
export function rupees(minor: number): string {
  return (minor / 100).toLocaleString("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: minor % 100 ? 2 : 0 });
}

export function humanize(v: string | null | undefined): string {
  if (!v) return "—";
  return v.charAt(0) + v.slice(1).toLowerCase().replaceAll("_", " ");
}

export function ago(v: string | Date): string {
  const h = Math.floor((Date.now() - new Date(v).getTime()) / 3_600_000);
  if (h < 1) return "under 1 h";
  if (h < 48) return `${h} h`;
  return `${Math.floor(h / 24)} d`;
}

/** Localised JSON field ({ en, ml }) → display text; English first, Malayalam fallback. */
export function i18n(v: Record<string, string> | string | null | undefined, locale: "en" | "ml" = "en"): string {
  if (!v) return "—";
  if (typeof v === "string") return v;
  return v[locale] || v.en || v.ml || Object.values(v)[0] || "—";
}

/** ISO instant → value for <input type="datetime-local"> in IST. */
export function toIstInput(iso: string | null | undefined): string {
  if (!iso) return "";
  return new Date(new Date(iso).getTime() + 5.5 * 3_600_000).toISOString().slice(0, 16);
}

/** <input type="datetime-local"> value, read as IST → ISO instant. */
export function fromIstInput(v: string): string {
  return new Date(`${v}:00+05:30`).toISOString();
}

/** Slugs and lower-case labels for display: "thiruvananthapuram" → "Thiruvananthapuram", "event-decor" → "Event Decor". */
export function cap(v: string | null | undefined): string {
  if (!v) return "—";
  return v
    .replace(/[-_]+/g, " ")
    .trim()
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");
}
