"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { PushSettingsForm } from "@/components/push/push-settings";
import { SendPush } from "@/components/push/send-push";
import { RequirePerm } from "@/components/require-perm";
import { cx, Loading, PageHeader } from "@/components/ui";

const VIEWS = [
  { key: "send", label: "Send" },
  { key: "settings", label: "Settings" },
] as const;

export default function PushPage() {
  return (
    <RequirePerm perm="content:write">
      <Suspense fallback={<Loading />}>
        <Push />
      </Suspense>
    </RequirePerm>
  );
}

function Push() {
  const router = useRouter();
  const view = useSearchParams().get("view") === "settings" ? "settings" : "send";
  return (
    <>
      <PageHeader title="Push notifications" sub={view === "send" ? "Write a message and send it to customers, vendors or one area." : "Which notifications go out on their own, and when."} />
      <div role="tablist" aria-label="Push notifications" className="mb-5 inline-flex rounded-xl bg-zinc-200/70 p-1 dark:bg-zinc-800">
        {VIEWS.map((v) => (
          <button
            key={v.key}
            role="tab"
            aria-selected={view === v.key}
            onClick={() => router.replace(`/push?view=${v.key}`, { scroll: false })}
            className={cx(
              "rounded-lg px-5 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-indigo-500",
              view === v.key ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-950 dark:text-zinc-50" : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100",
            )}
          >
            {v.label}
          </button>
        ))}
      </div>
      {view === "send" ? <SendPush /> : <PushSettingsForm />}
    </>
  );
}
