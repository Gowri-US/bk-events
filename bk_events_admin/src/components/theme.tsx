"use client";

import { Monitor, Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { THEME_KEY as KEY } from "@/lib/theme-script";

export type ThemeChoice = "light" | "dark" | "system";

function apply(choice: ThemeChoice) {
  const dark = choice === "dark" || (choice === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
}

function read(): ThemeChoice {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

/** Light → dark → system cycle. Remembers the choice per browser; "system" follows the OS live. */
export function ThemeToggle() {
  // Mounted only after the client-side auth check (never server-rendered), so reading storage here is safe.
  const [choice, setChoice] = useState<ThemeChoice>(read);

  useEffect(() => {
    apply(choice);
    if (choice !== "system") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const on = () => apply("system");
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [choice]);

  const next: ThemeChoice = choice === "light" ? "dark" : choice === "dark" ? "system" : "light";
  const set = () => {
    setChoice(next);
    try {
      localStorage.setItem(KEY, next);
    } catch {
      /* private mode: still switches for this page */
    }
  };
  const Icon = choice === "light" ? Sun : choice === "dark" ? Moon : Monitor;
  const label = `Theme: ${choice}. Switch to ${next}`;

  return (
    <button onClick={set} aria-label={label} title={label} className="grid size-9 place-items-center rounded-full text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800">
      <Icon className="size-[18px]" aria-hidden />
    </button>
  );
}
