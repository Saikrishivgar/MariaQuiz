"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  KeyRound,
  Loader2,
  Mail,
} from "lucide-react";

import { requestPasswordResetAction } from "@/app/actions/auth.actions";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function ForgotPasswordForm() {
  const [email, setEmail] = React.useState("");
  const [isPending, setIsPending] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [successMessage, setSuccessMessage] = React.useState<string | null>(
    null
  );

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);
    setIsPending(true);

    try {
      const result = await requestPasswordResetAction({ email });
      if (!result.success) {
        setErrorMessage(result.error.message);
        return;
      }
      setSuccessMessage(result.data.message);
    } catch {
      setErrorMessage(
        "Unable to submit password recovery request. Please try again."
      );
    } finally {
      setIsPending(false);
    }
  }

  return (
    <Card className="mx-auto w-full max-w-md border-slate-200/90 shadow-xs">
      <CardHeader className="space-y-2 pb-6">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-indigo-900">
          <KeyRound className="h-4 w-4" />
          Account Recovery
        </div>
        <CardTitle className="text-2xl font-semibold tracking-tight text-slate-900">
          Reset your password
        </CardTitle>
        <CardDescription>
          Enter the email address associated with your MariaQuiz teacher account
          and we will send a password reset link.
        </CardDescription>
      </CardHeader>

      <CardContent>
        {errorMessage && (
          <div
            role="alert"
            className="mb-5 flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50/90 p-3.5 text-xs font-medium text-red-900"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
            <span>{errorMessage}</span>
          </div>
        )}

        {successMessage && (
          <div
            role="status"
            className="mb-5 flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50/90 p-3.5 text-xs font-medium text-emerald-900"
          >
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
            <span>{successMessage}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="recovery-email">Teacher Email Address</Label>
            <div className="relative">
              <Mail className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <Input
                id="recovery-email"
                name="email"
                type="email"
                autoComplete="email"
                placeholder="educator@institution.edu"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={isPending}
                className="pl-9"
                required
              />
            </div>
          </div>

          <Button
            type="submit"
            variant="indigo"
            className="w-full"
            disabled={isPending}
          >
            {isPending ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Sending Recovery Link...
              </>
            ) : (
              "Send Recovery Link"
            )}
          </Button>
        </form>

        <div className="mt-6 border-t border-slate-100 pt-5 text-center text-xs text-slate-600">
          <Link
            href="/login"
            className="inline-flex items-center gap-1.5 font-semibold text-indigo-900 hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Teacher Login
          </Link>
        </div>
      </CardContent>
    </Card>
  );
}

