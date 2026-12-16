"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button, ErrorBox, Input, Label } from "@/components/ui";
import { errorMessage, post } from "@/lib/api";

/** Password-only mode returns `signed_in` (session cookies set); otherwise the authenticator step follows. */
type LoginResult = { signed_in?: boolean; mfa_token: string; mfa_enrolled: boolean; enrolment?: { secret: string; otpauth_url: string } };

const credsSchema = z.object({ email: z.email("Enter a valid email"), password: z.string().min(1, "Enter your password") });
const codeSchema = z.object({ code: z.string().regex(/^\d{6}$/, "Enter the 6-digit code") });

/** Admin sign-in (docs/12): email + password; an authenticator code follows only when the API requires it (ADMIN_MFA_REQUIRED). */
export default function LoginPage() {
  const [step, setStep] = useState<LoginResult | null>(null);
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-lg border border-zinc-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
        <h1 className="text-lg font-semibold">BK Events Admin</h1>
        {step ? <CodeStep login={step} onBack={() => setStep(null)} /> : <PasswordStep onDone={setStep} />}
      </div>
    </main>
  );
}

function PasswordStep({ onDone }: { onDone: (r: LoginResult) => void }) {
  const router = useRouter();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<z.infer<typeof credsSchema>>({ resolver: zodResolver(credsSchema) });

  const submit = handleSubmit(async (v) => {
    setError(null);
    try {
      const r = await post<LoginResult>("/auth/admin/login", v);
      if (r.signed_in) {
        qc.removeQueries({ queryKey: ["me"] });
        router.replace("/");
        return;
      }
      onDone(r);
    } catch (e) {
      setError(errorMessage(e));
    }
  });

  return (
    <form onSubmit={submit} className="mt-4 space-y-4" noValidate>
      <p className="text-sm text-zinc-500">Sign in with your staff account.</p>
      <Label text="Email">
        <Input type="email" autoComplete="username" autoFocus {...register("email")} />
        {formState.errors.email && <span className="text-xs text-red-600">{formState.errors.email.message}</span>}
      </Label>
      <Label text="Password">
        <Input type="password" autoComplete="current-password" {...register("password")} />
        {formState.errors.password && <span className="text-xs text-red-600">{formState.errors.password.message}</span>}
      </Label>
      <ErrorBox error={error} />
      <Button type="submit" className="w-full" disabled={formState.isSubmitting}>
        {formState.isSubmitting ? "Checking…" : "Continue"}
      </Button>
    </form>
  );
}

function CodeStep({ login, onBack }: { login: LoginResult; onBack: () => void }) {
  const router = useRouter();
  const qc = useQueryClient();
  const [qr, setQr] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<z.infer<typeof codeSchema>>({ resolver: zodResolver(codeSchema) });

  useEffect(() => {
    if (login.enrolment) QRCode.toDataURL(login.enrolment.otpauth_url, { margin: 1, width: 200 }).then(setQr, () => setQr(null));
  }, [login.enrolment]);

  const submit = handleSubmit(async ({ code }) => {
    setError(null);
    try {
      await post("/auth/admin/mfa", { mfa_token: login.mfa_token, code });
      qc.removeQueries({ queryKey: ["me"] });
      router.replace("/");
    } catch (e) {
      setError(errorMessage(e));
    }
  });

  return (
    <form onSubmit={submit} className="mt-4 space-y-4" noValidate>
      {login.enrolment ? (
        <div className="space-y-3 text-sm">
          <p>Set up two-step sign-in: scan this code with an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password), then enter the 6-digit code it shows.</p>
          {qr && (
            // eslint-disable-next-line @next/next/no-img-element -- data URL, nothing to optimise
            <img src={qr} alt="Authenticator QR code" width={200} height={200} className="mx-auto rounded border border-zinc-200 bg-white" />
          )}
          <details className="text-xs text-zinc-500">
            <summary className="cursor-pointer">Can&apos;t scan? Enter the key manually</summary>
            <code className="mt-1 block break-all select-all">{login.enrolment.secret}</code>
          </details>
        </div>
      ) : (
        <p className="text-sm text-zinc-500">Enter the 6-digit code from your authenticator app.</p>
      )}
      <Label text="Code">
        <Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus {...register("code")} />
        {formState.errors.code && <span className="text-xs text-red-600">{formState.errors.code.message}</span>}
      </Label>
      <ErrorBox error={error} />
      <Button type="submit" className="w-full" disabled={formState.isSubmitting}>
        {formState.isSubmitting ? "Verifying…" : "Sign in"}
      </Button>
      <button type="button" onClick={onBack} className="w-full text-center text-xs text-zinc-500 hover:underline">
        Use a different account
      </button>
    </form>
  );
}
