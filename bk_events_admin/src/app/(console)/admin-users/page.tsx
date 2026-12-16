"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Plus, RefreshCw } from "lucide-react";
import { useState } from "react";
import { RequirePerm } from "@/components/require-perm";
import { Button, Card, Dialog, Empty, ErrorBox, Input, Label, Loading, PageHeader, StatusBadge, Table, Td } from "@/components/ui";
import { api, errorMessage, get, post } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useRoles, type Role } from "@/lib/rbac";
import { dateTime } from "@/lib/format";

type AdminUser = { id: string; email: string; full_name: string | null; status: string; roles: string[]; mfa_enrolled: boolean; last_login_at: string | null };

export default function AdminUsersPage() {
  return (
    <RequirePerm perm="admin:manage">
      <AdminUsers />
    </RequirePerm>
  );
}

function AdminUsers() {
  const { me } = useAuth();
  const [dialog, setDialog] = useState<AdminUser | "new" | null>(null);
  const users = useQuery({ queryKey: ["admin-users"], queryFn: async () => (await get<{ data: AdminUser[] }>("/admin/users")).data });
  const roles = useRoles();
  const roleName = (key: string) => roles.data?.roles.find((r) => r.key === key)?.name ?? key;

  return (
    <>
      <PageHeader
        title="Admin users"
        sub="Staff accounts for this console. Every change to roles or status signs the person out everywhere."
        actions={<Button onClick={() => setDialog("new")}><Plus className="size-4" aria-hidden /> Add admin</Button>}
      />
      <Card>
        <ErrorBox error={users.error} />
        {users.isLoading ? (
          <Loading />
        ) : !users.data?.length ? (
          <Empty text="No admin users" />
        ) : (
          <Table head={["Name", "Roles", "Status", "Authenticator", "Last sign-in", ""]}>
            {users.data.map((u) => (
              <tr key={u.id}>
                <Td>
                  {u.full_name ?? "—"} {u.id === me?.id && <span className="text-xs text-zinc-500">(you)</span>}
                  <div className="text-xs text-zinc-500">{u.email}</div>
                </Td>
                <Td className="text-xs">{u.roles.map(roleName).join(", ")}</Td>
                <Td><StatusBadge status={u.status} /></Td>
                <Td>{u.mfa_enrolled ? <span className="text-emerald-700 dark:text-emerald-400">Set up</span> : <span className="text-amber-700 dark:text-amber-400">On first sign-in</span>}</Td>
                <Td className="whitespace-nowrap">{dateTime(u.last_login_at)}</Td>
                <Td><Button variant="secondary" className="px-2 py-1 text-xs" onClick={() => setDialog(u)}>Manage</Button></Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      {dialog === "new" && roles.data && <CreateDialog roles={roles.data.roles} onClose={() => setDialog(null)} />}
      {dialog && dialog !== "new" && roles.data && <ManageDialog user={dialog} roles={roles.data.roles} self={dialog.id === me?.id} onClose={() => setDialog(null)} />}
    </>
  );
}

function RolePicker({ roles, value, onChange }: { roles: Role[]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <fieldset className="space-y-1">
      <legend className="mb-1 font-medium">Roles</legend>
      {roles.map((r) => (
        <label key={r.key} className="flex items-start gap-2">
          <input type="checkbox" className="mt-1" checked={value.includes(r.key)} onChange={(e) => onChange(e.target.checked ? [...value, r.key] : value.filter((k) => k !== r.key))} />
          <span>
            {r.name} <span className="text-xs text-zinc-500">{r.permissions.length} permissions{r.system ? " · system" : ""}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/** 16 random characters from an unambiguous alphabet, generated in the browser and shown once. */
function tempPassword(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

function CreateDialog({ roles, onClose }: { roles: Role[]; onClose: () => void }) {
  const qc = useQueryClient();
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [keys, setKeys] = useState<string[]>([]);
  const [password, setPassword] = useState(tempPassword);
  const [created, setCreated] = useState(false);
  const [copied, setCopied] = useState(false);
  const m = useMutation({
    mutationFn: () => post("/admin/users", { email: email.trim().toLowerCase(), full_name: name.trim(), role_keys: keys, temp_password: password }),
    onSuccess: () => {
      setCreated(true);
      qc.invalidateQueries({ queryKey: ["admin-users"] });
    },
  });
  const copy = async () => {
    await navigator.clipboard.writeText(password).catch(() => undefined);
    setCopied(true);
  };

  if (created)
    return (
      <Dialog open title="Admin added" onClose={onClose}>
        <div className="space-y-4 text-sm">
          <p>Share these details with {name} privately (not by email alongside the address). This password is shown only now.</p>
          <div className="rounded-md bg-zinc-100 p-3 dark:bg-zinc-800">
            <div>{email}</div>
            <div className="mt-1 flex items-center gap-2 font-mono">
              {password}
              <button onClick={copy} aria-label="Copy password" className="text-indigo-700 dark:text-indigo-400"><Copy className="size-4" /></button>
              {copied && <span className="text-xs text-emerald-700">Copied</span>}
            </div>
          </div>
          <p className="text-zinc-500">At first sign-in they set up an authenticator app.</p>
          <div className="flex justify-end"><Button onClick={onClose}>Done</Button></div>
        </div>
      </Dialog>
    );

  const valid = /^\S+@\S+\.\S+$/.test(email.trim()) && name.trim() && keys.length > 0 && password.length >= 12;
  return (
    <Dialog open title="Add admin" onClose={onClose}>
      <div className="space-y-4 text-sm">
        <Label text="Work email"><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Label>
        <Label text="Full name"><Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} /></Label>
        <RolePicker roles={roles} value={keys} onChange={setKeys} />
        <Label text="Temporary password">
          <div className="flex gap-2">
            <Input value={password} readOnly className="font-mono" />
            <Button variant="secondary" aria-label="New password" onClick={() => setPassword(tempPassword())}><RefreshCw className="size-4" /></Button>
          </div>
        </Label>
        <ErrorBox error={m.error ? errorMessage(m.error) : null} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button disabled={!valid || m.isPending} onClick={() => m.mutate()}>{m.isPending ? "Adding…" : "Add admin"}</Button>
        </div>
      </div>
    </Dialog>
  );
}

function ManageDialog({ user, roles, self, onClose }: { user: AdminUser; roles: Role[]; self: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [keys, setKeys] = useState(user.roles);
  const [confirmReset, setConfirmReset] = useState(false);
  const done = () => {
    qc.invalidateQueries({ queryKey: ["admin-users"] });
    qc.invalidateQueries({ queryKey: ["roles"] });
    onClose();
  };
  const update = useMutation({ mutationFn: (body: { role_keys?: string[]; status?: string }) => api("PATCH", `/admin/users/${user.id}`, { body }), onSuccess: done });
  const reset = useMutation({ mutationFn: () => post(`/admin/users/${user.id}/reset-mfa`), onSuccess: done });
  const changed = keys.length !== user.roles.length || keys.some((k) => !user.roles.includes(k));
  const err = update.error ?? reset.error;

  return (
    <Dialog open title={`${user.full_name ?? user.email}${self ? " (you)" : ""}`} onClose={onClose}>
      <div className="space-y-5 text-sm">
        <div className="space-y-2">
          <RolePicker roles={roles} value={keys} onChange={setKeys} />
          <Button disabled={!changed || keys.length === 0 || update.isPending} onClick={() => update.mutate({ role_keys: keys })}>Save roles</Button>
        </div>
        <div className="space-y-2 border-t border-zinc-200 pt-4 dark:border-zinc-800">
          <div className="font-medium">Authenticator</div>
          <p className="text-zinc-500">If they lost their phone: they set up a new authenticator at next sign-in.</p>
          {confirmReset ? (
            <div className="flex gap-2">
              <Button variant="danger" disabled={reset.isPending} onClick={() => reset.mutate()}>Yes, reset</Button>
              <Button variant="secondary" onClick={() => setConfirmReset(false)}>No</Button>
            </div>
          ) : (
            <Button variant="secondary" onClick={() => setConfirmReset(true)}>Reset authenticator</Button>
          )}
        </div>
        {!self && (
          <div className="space-y-2 border-t border-zinc-200 pt-4 dark:border-zinc-800">
            <div className="font-medium">Access</div>
            {user.status === "ACTIVE" ? (
              <Button variant="danger" disabled={update.isPending} onClick={() => update.mutate({ status: "SUSPENDED" })}>Suspend (signs out now)</Button>
            ) : (
              <Button disabled={update.isPending} onClick={() => update.mutate({ status: "ACTIVE" })}>Reactivate</Button>
            )}
          </div>
        )}
        <ErrorBox error={err ? errorMessage(err) : null} />
        <div className="flex justify-end"><Button variant="secondary" onClick={onClose}>Close</Button></div>
      </div>
    </Dialog>
  );
}
