"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, type ReactNode } from "react";
import { ApiError, get, post } from "./api";

export type Me = { id: string; full_name: string | null; email: string | null; roles: string[]; permissions: string[] };

type AuthState = { me: Me | undefined; loading: boolean; can: (...perms: string[]) => boolean; signOut: () => Promise<void> };

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const router = useRouter();
  const { data: me, isLoading } = useQuery({
    queryKey: ["me"],
    queryFn: () => get<Me>("/auth/admin/me"),
    retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2,
    staleTime: 5 * 60_000,
  });

  // `*` is never granted implicitly; super admins receive the full permission list from the API.
  const can = useCallback((...perms: string[]) => !!me && perms.every((p) => me.permissions.includes(p)), [me]);

  const signOut = useCallback(async () => {
    await post("/auth/admin/logout").catch(() => undefined);
    qc.clear();
    router.replace("/login");
  }, [qc, router]);

  return <AuthContext value={{ me, loading: isLoading, can, signOut }}>{children}</AuthContext>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth outside AuthProvider");
  return ctx;
}
