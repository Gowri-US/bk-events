import { useQuery } from "@tanstack/react-query";
import { get } from "./api";

export type Role = { id: string; key: string; name: string; system: boolean; users: number; permissions: string[] };
export type RolesResponse = { roles: Role[]; permissions: { key: string; description: string }[] };

/** ADMIN-scope roles + the permission catalogue (requires admin:manage). */
export const useRoles = () => useQuery({ queryKey: ["roles"], queryFn: () => get<RolesResponse>("/admin/roles") });
