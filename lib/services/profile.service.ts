import type { SupabaseClient } from "@supabase/supabase-js";

import { isSupabaseConfigured } from "@/lib/supabase/env";
import { verifyTeacherOwnership } from "@/lib/supabase/game-security";
import { createClient } from "@/lib/supabase/server";
import {
  updateTeacherProfileSchema,
  type UpdateTeacherProfileInput,
} from "@/lib/validations/profile.schema";
import type { AuthenticatedTeacher, Database, ServiceResult } from "@/types";

if (typeof window !== "undefined") {
  throw new Error(
    "Security Violation: lib/services/profile.service.ts must only be executed on the server."
  );
}

export interface ProfileServiceDependencies {
  readonly getSupabaseClient?: () => Promise<SupabaseClient<Database>>;
  readonly isConfigured?: () => boolean;
}

/**
 * Retrieves the currently authenticated Teacher's profile from `public.profiles`.
 * Always resolves identity on the server via `supabase.auth.getUser()` — never
 * trusts a client-supplied user ID.
 */
export async function getTeacherProfile(
  deps: ProfileServiceDependencies = {}
): Promise<ServiceResult<AuthenticatedTeacher>> {
  const configured = deps.isConfigured
    ? deps.isConfigured()
    : isSupabaseConfigured();

  if (!configured) {
    return {
      success: false,
      error: {
        code: "SUPABASE_NOT_CONFIGURED",
        message: "Supabase environment variables are not configured.",
      },
    };
  }

  try {
    const supabase = deps.getSupabaseClient
      ? await deps.getSupabaseClient()
      : await createClient();

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user || !user.email) {
      return {
        success: false,
        error: {
          code: "UNAUTHORIZED",
          message: "You must be signed in as a teacher to view your profile.",
        },
      };
    }

    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select(
        "id, email, full_name, role, institution, avatar_url, created_at, updated_at"
      )
      .eq("id", user.id)
      .maybeSingle();

    if (profileError) {
      return {
        success: false,
        error: {
          code: "PROFILE_FETCH_FAILED",
          message: profileError.message,
        },
      };
    }

    if (profile && profile.role !== "teacher") {
      return {
        success: false,
        error: {
          code: "FORBIDDEN_ROLE",
          message: "Access denied: account does not have teacher privileges.",
        },
      };
    }

    return {
      success: true,
      data: {
        id: user.id,
        email: profile?.email ?? user.email,
        fullName:
          profile?.full_name ??
          (typeof user.user_metadata?.full_name === "string"
            ? user.user_metadata.full_name
            : null),
        role: "teacher",
        institution: profile?.institution ?? null,
        avatarUrl: profile?.avatar_url ?? null,
        createdAt: profile?.created_at,
        updatedAt: profile?.updated_at,
      },
    };
  } catch (err) {
    const rawMsg =
      err instanceof Error ? err.message : "Failed to load teacher profile.";
    return {
      success: false,
      error: {
        code: "PROFILE_SERVICE_ERROR",
        message: rawMsg,
      },
    };
  }
}

/**
 * Updates the authenticated Teacher's mutable profile fields (`full_name`,
 * `institution`, `avatar_url`).
 *
 * Security guarantees:
 * 1. Rejects any payload containing `role`, `id`, `email`, or `created_at` via
 *    `updateTeacherProfileSchema` (`.strict()`).
 * 2. Resolves teacher identity exclusively from `supabase.auth.getUser()`.
 * 3. If an optional `expectedTeacherId` is supplied, verifies ownership via
 *    `verifyTeacherOwnership` and rejects mismatches.
 */
export async function updateTeacherProfile(
  input: UpdateTeacherProfileInput,
  options: {
    readonly expectedTeacherId?: string;
    readonly deps?: ProfileServiceDependencies;
  } = {}
): Promise<ServiceResult<AuthenticatedTeacher>> {
  // Explicitly guard against role or identity tampering even before schema parse
  if (
    input &&
    typeof input === "object" &&
    ("role" in input || "id" in input || "email" in input)
  ) {
    return {
      success: false,
      error: {
        code: "FORBIDDEN_FIELD_MODIFICATION",
        message:
          "Security Violation: Role, email, and account ID cannot be modified through profile updates.",
      },
    };
  }

  const parsed = updateTeacherProfileSchema.safeParse(input);
  if (!parsed.success) {
    const fieldErrors = parsed.error.flatten().fieldErrors;
    const firstError =
      Object.values(fieldErrors).flat()[0] ??
      "Invalid profile update parameters.";
    return {
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message: firstError,
        fieldErrors,
      },
    };
  }

  const deps = options.deps ?? {};
  const configured = deps.isConfigured
    ? deps.isConfigured()
    : isSupabaseConfigured();

  if (!configured) {
    return {
      success: false,
      error: {
        code: "SUPABASE_NOT_CONFIGURED",
        message: "Supabase environment variables are not configured.",
      },
    };
  }

  try {
    const supabase = deps.getSupabaseClient
      ? await deps.getSupabaseClient()
      : await createClient();

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user || !user.email) {
      return {
        success: false,
        error: {
          code: "UNAUTHORIZED",
          message: "You must be signed in as a teacher to update your profile.",
        },
      };
    }

    if (
      options.expectedTeacherId &&
      !verifyTeacherOwnership({
        authenticatedTeacherId: user.id,
        resourceOwnerTeacherId: options.expectedTeacherId,
      })
    ) {
      return {
        success: false,
        error: {
          code: "FORBIDDEN_OWNERSHIP_MISMATCH",
          message: "Unauthorized: You can only update your own teacher profile.",
        },
      };
    }

    const { fullName, institution, avatarUrl } = parsed.data;

    // Only mutable columns are sent in the UPDATE payload
    const { data: updatedProfile, error: updateError } = await supabase
      .from("profiles")
      .update({
        full_name: fullName,
        institution,
        avatar_url: avatarUrl,
        updated_at: new Date().toISOString(),
      })
      .eq("id", user.id)
      .select(
        "id, email, full_name, role, institution, avatar_url, created_at, updated_at"
      )
      .single();

    if (updateError || !updatedProfile) {
      return {
        success: false,
        error: {
          code: "PROFILE_UPDATE_FAILED",
          message:
            updateError?.message ?? "Unable to update teacher profile record.",
        },
      };
    }

    return {
      success: true,
      data: {
        id: updatedProfile.id,
        email: updatedProfile.email,
        fullName: updatedProfile.full_name,
        role: "teacher",
        institution: updatedProfile.institution,
        avatarUrl: updatedProfile.avatar_url,
        createdAt: updatedProfile.created_at,
        updatedAt: updatedProfile.updated_at,
      },
    };
  } catch (err) {
    const rawMsg =
      err instanceof Error ? err.message : "Failed to update teacher profile.";
    return {
      success: false,
      error: {
        code: "PROFILE_SERVICE_ERROR",
        message: rawMsg,
      },
    };
  }
}

