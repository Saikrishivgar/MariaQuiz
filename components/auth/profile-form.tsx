"use client";

import * as React from "react";
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  Image as ImageIcon,
  Loader2,
  Mail,
  Shield,
  User,
} from "lucide-react";

import { updateTeacherProfileAction } from "@/app/actions/auth.actions";
import { Badge } from "@/components/ui/badge";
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
import type { AuthenticatedTeacher } from "@/types";

export interface ProfileFormProps {
  readonly profile: AuthenticatedTeacher;
}

export function ProfileForm({ profile }: ProfileFormProps) {
  const [fullName, setFullName] = React.useState(profile.fullName ?? "");
  const [institution, setInstitution] = React.useState(
    profile.institution ?? ""
  );
  const [avatarUrl, setAvatarUrl] = React.useState(profile.avatarUrl ?? "");

  const [isPending, setIsPending] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<
    Record<string, string[]>
  >({});
  const [successMessage, setSuccessMessage] = React.useState<string | null>(
    null
  );

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErrorMessage(null);
    setFieldErrors({});
    setSuccessMessage(null);
    setIsPending(true);

    try {
      const result = await updateTeacherProfileAction({
        fullName,
        institution,
        avatarUrl,
      });

      if (!result.success) {
        setErrorMessage(result.error.message);
        if (result.error.fieldErrors) {
          setFieldErrors(result.error.fieldErrors);
        }
        return;
      }

      setSuccessMessage("Teacher profile updated successfully.");
    } finally {
      setIsPending(false);
    }
  }

  return (
    <Card className="mx-auto w-full max-w-2xl border-slate-200/90 shadow-xs">
      <CardHeader className="space-y-2 pb-6">
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="text-xl font-semibold text-slate-900">
            Educator Profile Settings
          </CardTitle>
          <Badge variant="indigo">
            <Shield className="h-3.5 w-3.5" />
            Role: {profile.role.toUpperCase()}
          </Badge>
        </div>
        <CardDescription>
          Manage your educator identity and institutional details. Account role
          and verified email address are protected by platform security.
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
            <Label htmlFor="profile-email">Verified Email (Read-Only)</Label>
            <div className="relative">
              <Mail className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <Input
                id="profile-email"
                type="email"
                value={profile.email}
                disabled
                readOnly
                className="bg-slate-50 pl-9 text-slate-500"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="profile-full-name">Full Name</Label>
            <div className="relative">
              <User className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <Input
                id="profile-full-name"
                name="fullName"
                type="text"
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
            <Label htmlFor="profile-institution">
              Institution / Organization (Optional)
            </Label>
            <div className="relative">
              <Building2 className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <Input
                id="profile-institution"
                name="institution"
                type="text"
                placeholder="Department of Computer Science"
                value={institution}
                onChange={(e) => setInstitution(e.target.value)}
                disabled={isPending}
                aria-invalid={Boolean(fieldErrors.institution)}
                className="pl-9"
              />
            </div>
            {fieldErrors.institution?.[0] && (
              <p className="text-xs text-red-600">
                {fieldErrors.institution[0]}
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="profile-avatar-url">
              Avatar HTTPS URL (Optional)
            </Label>
            <div className="relative">
              <ImageIcon className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <Input
                id="profile-avatar-url"
                name="avatarUrl"
                type="url"
                placeholder="https://example.edu/avatars/educator.png"
                value={avatarUrl}
                onChange={(e) => setAvatarUrl(e.target.value)}
                disabled={isPending}
                aria-invalid={Boolean(fieldErrors.avatarUrl)}
                className="pl-9"
              />
            </div>
            {fieldErrors.avatarUrl?.[0] && (
              <p className="text-xs text-red-600">{fieldErrors.avatarUrl[0]}</p>
            )}
          </div>

          <div className="flex justify-end pt-2">
            <Button type="submit" variant="indigo" disabled={isPending}>
              {isPending ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Saving Changes...
                </>
              ) : (
                "Save Profile Changes"
              )}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

