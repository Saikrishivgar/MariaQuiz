"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, Loader2, Lock, Mail, ShieldCheck } from "lucide-react";

import { loginTeacherAction } from "@/app/actions/auth.actions";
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

export interface LoginFormProps {
  readonly redirectTo?: string | null;
}

export function LoginForm({ redirectTo }: LoginFormProps) {
  const router = useRouter();
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [rememberMe, setRememberMe] = React.useState(true);

  const [isPending, setIsPending] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<
    Record<string, string[]>
  >({});

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErrorMessage(null);
    setFieldErrors({});
    setIsPending(true);

    try {
      const result = await loginTeacherAction(
        {
          email,
          password,
          rememberMe,
        },
        redirectTo
      );

      if (!result.success) {
        setErrorMessage(result.error.message);
        if (result.error.fieldErrors) {
          setFieldErrors(result.error.fieldErrors);
        }
        return;
      }

      router.push(result.data.redirectTo);
      router.refresh();
    } catch {
      setErrorMessage(
        "Unable to submit sign-in request. Please verify that the application server is running and try again."
      );
    } finally {
      setIsPending(false);
    }
  }

  return (
    <Card className="mx-auto w-full max-w-md border-slate-200/90 shadow-xs">
      <CardHeader className="space-y-2 pb-6">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-indigo-900">
          <ShieldCheck className="h-4 w-4" />
          Educator Portal
        </div>
        <CardTitle className="text-2xl font-semibold tracking-tight text-slate-900">
          Sign in to MariaQuiz
        </CardTitle>
        <CardDescription>
          Access your examination dashboard, classroom rosters, and live quiz
          sessions.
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

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="login-email">Email Address</Label>
            <div className="relative">
              <Mail className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <Input
                id="login-email"
                name="email"
                type="email"
                autoComplete="email"
                placeholder="educator@institution.edu"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={isPending}
                aria-invalid={Boolean(fieldErrors.email)}
                className="pl-9"
                required
              />
            </div>
            {fieldErrors.email?.[0] && (
              <p className="text-xs text-red-600">{fieldErrors.email[0]}</p>
            )}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label htmlFor="login-password">Password</Label>
              <Link
                href="/forgot-password"
                className="text-xs font-medium text-indigo-900 hover:underline"
              >
                Forgot password?
              </Link>
            </div>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <Input
                id="login-password"
                name="password"
                type="password"
                autoComplete="current-password"
                placeholder="Enter your password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={isPending}
                aria-invalid={Boolean(fieldErrors.password)}
                className="pl-9"
                required
              />
            </div>
            {fieldErrors.password?.[0] && (
              <p className="text-xs text-red-600">{fieldErrors.password[0]}</p>
            )}
          </div>

          <div className="flex items-center justify-between pt-1">
            <label
              htmlFor="login-remember"
              className="flex cursor-pointer items-center gap-2 text-xs text-slate-600 select-none"
            >
              <input
                id="login-remember"
                name="rememberMe"
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
                disabled={isPending}
                className="h-4 w-4 rounded border-slate-300 text-indigo-900 focus:ring-indigo-800"
              />
              Remember session on this device
            </label>
          </div>

          <Button
            type="submit"
            variant="indigo"
            className="mt-2 w-full"
            disabled={isPending}
          >
            {isPending ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Signing In...
              </>
            ) : (
              "Sign In"
            )}
          </Button>
        </form>

        <div className="mt-6 border-t border-slate-100 pt-5 text-center text-xs text-slate-600">
          New to MariaQuiz?{" "}
          <Link
            href="/signup"
            className="font-semibold text-indigo-900 underline-offset-4 hover:underline"
          >
            Create a Teacher account
          </Link>
        </div>
      </CardContent>
    </Card>
  );
}

