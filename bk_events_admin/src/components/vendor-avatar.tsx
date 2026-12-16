import { Store } from "lucide-react";

/** Vendor logo, or initials when none is uploaded. */
export function VendorAvatar({ name, url, size = "size-9" }: { name: string; url: string | null; size?: string }) {
  if (url)
    // eslint-disable-next-line @next/next/no-img-element -- vendor logos come from the storage host; no Next image loader configured
    return <img src={url} alt="" className={`${size} shrink-0 rounded-lg object-cover ring-1 ring-zinc-200 dark:ring-zinc-700`} />;
  return (
    <span className={`${size} grid shrink-0 place-items-center rounded-lg bg-indigo-100 text-xs font-semibold text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200`}>
      {name.trim().slice(0, 2).toUpperCase() || <Store className="size-4" />}
    </span>
  );
}
