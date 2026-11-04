"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Lock,
  Mail,
  ShieldCheck,
  User,
} from "lucide-react";

import { signupTeacherAction } from "@/app/actions/auth.actions";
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

export function SignupForm() {
  const router = useRouter();
  const [fullName, setFullName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [confirmPassword, setConfirmPassword] = React.useState("");

  const [isPending, setIsPending] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<
    Record<string, string[]>
  >({});
  const [successNotice, setSuccessNotice] = React.useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErrorMessage(null);
    setFieldErrors({});
    setSuccessNotice(null);
    setIsPending(true);

    try {
      const result = await signupTeacherAction({
        fullName,
        email,
        password,
        confirmPassword,
      });

      if (!result.success) {
        setErrorMessage(result.error.message);
        if (result.error.fieldErrors) {
          setFieldErrors(result.error.fieldErrors);
        }
        return;
      }

      if (result.data.requiresEmailConfirmation) {
        setSuccessNotice(
          `Account created for ${result.data.email}. Please check your inbox to verify your email address before signing in.`
        );
        setPassword("");
        setConfirmPassword("");
      } else {
        router.push(result.data.redirectTo);
        router.refresh();
      }
    } catch {
      setErrorMessage(
        "Unable to submit registration request. Please verify that the application server is running and try again."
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
          Educator Registration
        </div>
        <CardTitle className="text-2xl font-semibold tracking-tight text-slate-900">
          Create your Teacher Account
        </CardTitle>
        <CardDescription>
          Author structured assessments, manage classrooms, and host live
          examination sessions on MariaQuiz.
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

        {successNotice && (
          <div
            role="status"
            className="mb-5 flex flex-col gap-2 rounded-lg border border-emerald-200 bg-emerald-50/90 p-4 text-xs font-medium text-emerald-900"
          >
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
              <span>{successNotice}</span>
            </div>
            <div className="pl-6 pt-1">
              <Link
                href="/login"
                className="font-semibold text-indigo-900 underline underline-offset-4 hover:text-indigo-700"
              >
                Proceed to Teacher Login &rarr;
              </Link>
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="signup-full-name">Full Name</Label>
            <div className="relative">
              <User className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <Input
                id="signup-full-name"
                name="fullName"
                type="text"
                autoComplete="name"
                placeholder="Dr. Maria Laurent"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                disabled={isPending}
                aria-invalid={Boolean(fieldErrors.fullName)}
                className="pl-9"
                required
              />
            </div>
            {fieldErrors.fullName?.[0] && (
              <p className="text-xs text-red-600">{fieldErrors.fullName[0]}</p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="signup-email">Institutional or Work Email</Label>
            <div className="relative">
              <Mail className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <Input
                id="signup-email"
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
            <Label htmlFor="signup-password">Password</Label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <Input
                id="signup-password"
                name="password"
                type="password"
                autoComplete="new-password"
                placeholder="Minimum 8 chars (A-Z, a-z, 0-9)"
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

          <div className="space-y-1.5">
            <Label htmlFor="signup-confirm-password">Confirm Password</Label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <Input
                id="signup-confirm-password"
                name="confirmPassword"
                type="password"
                autoComplete="new-password"
                placeholder="Re-enter your password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                disabled={isPending}
                aria-invalid={Boolean(fieldErrors.confirmPassword)}
                className="pl-9"
                required
              />
            </div>
            {fieldErrors.confirmPassword?.[0] && (
              <p className="text-xs text-red-600">
                {fieldErrors.confirmPassword[0]}
              </p>
            )}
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
                Creating Teacher Account...
              </>
            ) : (
              "Create Account"
            )}
          </Button>
        </form>

        <div className="mt-6 border-t border-slate-100 pt-5 text-center text-xs text-slate-600">
          Already have a MariaQuiz educator account?{" "}
          <Link
            href="/login"
            className="font-semibold text-indigo-900 underline-offset-4 hover:underline"
          >
            Sign in here
          </Link>
        </div>
      </CardContent>
    </Card>
  );
}

