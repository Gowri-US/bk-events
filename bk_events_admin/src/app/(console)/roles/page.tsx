"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Lock, Plus } from "lucide-react";
import { useState } from "react";
import { RequirePerm } from "@/components/require-perm";
import { Button, Card, Dialog, Empty, ErrorBox, Input, Label, Loading, PageHeader, Table, Td } from "@/components/ui";
import { api, errorMessage, post } from "@/lib/api";
import { useRoles, type Role, type RolesResponse } from "@/lib/rbac";

/** Customer/vendor-app permissions are not meaningful on staff roles; admin:manage is reserved for SUPER_ADMIN. */
const HIDDEN = new Set(["profile:manage", "event:manage", "booking:request", "review:write", "vendor:onboard", "admin:manage"]);
const GROUPS: [string, string[]][] = [
  ["Overview & reports", ["dashboard", "report", "audit"]],
  ["Customers & vendors", ["customer", "vendor", "commission"]],
  ["Catalog & content", ["category", "service", "content", "settings"]],
  ["Bookings & support", ["booking", "dispute", "support"]],
  ["Money", ["payment", "refund", "payout", "coupon"]],
];

export default function RolesPage() {
  return (
    <RequirePerm perm="admin:manage">
      <Roles />
    </RequirePerm>
  );
}

function Roles() {
  const { data, error, isLoading } = useRoles();
  const [dialog, setDialog] = useState<Role | "new" | null>(null);

  return (
    <>
      <PageHeader
        title="Roles"
        sub="System roles are fixed. Custom roles combine permissions; changes apply to everyone holding the role on their next action."
        actions={<Button onClick={() => setDialog("new")}><Plus className="size-4" aria-hidden /> New role</Button>}
      />
      <Card>
        <ErrorBox error={error} />
        {isLoading ? (
          <Loading />
        ) : !data?.roles.length ? (
          <Empty text="No roles" />
        ) : (
          <Table head={["Role", "Permissions", "People", ""]}>
            {data.roles.map((r) => (
              <tr key={r.id}>
                <Td>
                  <span className="inline-flex items-center gap-1 font-medium">{r.system && <Lock className="size-3 text-zinc-400" aria-label="System role" />}{r.name}</span>
                  <div className="font-mono text-xs text-zinc-500">{r.key}</div>
                </Td>
                <Td className="max-w-md text-xs text-zinc-600 dark:text-zinc-400">{r.key === "SUPER_ADMIN" ? "Everything" : r.permissions.join(", ") || "—"}</Td>
                <Td className="tabular-nums">{r.users}</Td>
                <Td><Button variant="secondary" className="px-2 py-1 text-xs" onClick={() => setDialog(r)}>{r.system ? "View" : "Edit"}</Button></Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      {dialog && data && <RoleDialog role={dialog === "new" ? null : dialog} catalogue={data.permissions} onClose={() => setDialog(null)} />}
    </>
  );
}

function RoleDialog({ role, catalogue, onClose }: { role: Role | null; catalogue: RolesResponse["permissions"]; onClose: () => void }) {
  const qc = useQueryClient();
  const readOnly = !!role?.system;
  const [key, setKey] = useState(role?.key ?? "");
  const [name, setName] = useState(role?.name ?? "");
  const [perms, setPerms] = useState<string[]>(role?.permissions ?? []);
  const shown = catalogue.filter((p) => !HIDDEN.has(p.key));
  const grouped = GROUPS.map(([label, prefixes]) => [label, shown.filter((p) => prefixes.includes(p.key.split(":")[0]))] as const);
  const other = shown.filter((p) => !GROUPS.some(([, prefixes]) => prefixes.includes(p.key.split(":")[0])));

  const m = useMutation({
    mutationFn: () => (role ? api("PATCH", `/admin/roles/${role.id}`, { body: { name: name.trim(), permissions: perms } }) : post("/admin/roles", { key, name: name.trim(), permissions: perms })),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["roles"] });
      onClose();
    },
  });
  const valid = /^[A-Z][A-Z0-9_]{2,49}$/.test(key) && name.trim().length >= 2;


  return (
    <Dialog open title={role ? (readOnly ? `${role.name} (system role)` : `Edit ${role.name}`) : "New role"} onClose={onClose}>
      <div className="space-y-4 text-sm">
        <div className="grid grid-cols-2 gap-3">
          <Label text="Key (A–Z, 0–9, _)">
            <Input value={key} disabled={!!role} className="font-mono" maxLength={50} onChange={(e) => setKey(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, ""))} placeholder="FINANCE_VIEWER" />
          </Label>
          <Label text="Name"><Input value={name} disabled={readOnly} maxLength={100} onChange={(e) => setName(e.target.value)} /></Label>
        </div>
        {role?.key === "SUPER_ADMIN" ? (
          <p className="text-zinc-500">Super admins hold every permission, including managing admins and roles.</p>
        ) : (
          <div className="space-y-4">
            {grouped.map(([label, items]) => <Group key={label} label={label} items={items} perms={perms} setPerms={setPerms} readOnly={readOnly} />)}
            <Group label="Other" items={other} perms={perms} setPerms={setPerms} readOnly={readOnly} />
          </div>
        )}
        <ErrorBox error={m.error ? errorMessage(m.error) : null} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>{readOnly ? "Close" : "Cancel"}</Button>
          {!readOnly && <Button disabled={!valid || m.isPending} onClick={() => m.mutate()}>{m.isPending ? "Saving…" : role ? "Save" : "Create role"}</Button>}
        </div>
      </div>
    </Dialog>
  );
}

function Group({ label, items, perms, setPerms, readOnly }: { label: string; items: readonly { key: string; description: string }[]; perms: string[]; setPerms: (f: (s: string[]) => string[]) => void; readOnly: boolean }) {
  return (
    items.length ? (
      <fieldset className="space-y-1">
        <legend className="mb-1 text-xs font-semibold text-zinc-500 uppercase">{label}</legend>
        {items.map((p) => (
          <label key={p.key} className="flex items-start gap-2">
            <input type="checkbox" className="mt-1" disabled={readOnly} checked={perms.includes(p.key)} onChange={(e) => setPerms((s) => (e.target.checked ? [...s, p.key] : s.filter((x) => x !== p.key)))} />
            <span>
              {p.description} <span className="font-mono text-xs text-zinc-500">{p.key}</span>
            </span>
          </label>
        ))}
      </fieldset>
    ) : null
  );
}
