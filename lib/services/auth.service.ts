import dns from "node:dns/promises";
import type { SupabaseClient } from "@supabase/supabase-js";

import { resolveApplicationBaseUrl } from "@/lib/qr/join-url";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { sanitizeRedirectPath } from "@/lib/supabase/middleware";
import { createClient } from "@/lib/supabase/server";
import {
  forgotPasswordSchema,
  teacherLoginSchema,
  teacherSignupSchema,
  type ForgotPasswordInput,
  type TeacherLoginInput,
  type TeacherSignupInput,
} from "@/lib/validations/auth.schema";
import type { Database, ServiceResult } from "@/types";

if (typeof window !== "undefined") {
  throw new Error(
    "Security Violation: lib/services/auth.service.ts must only be executed on the server."
  );
}

export interface TeacherSignupResult {
  readonly userId: string;
  readonly email: string;
  readonly fullName: string;
  readonly requiresEmailConfirmation: boolean;
  readonly redirectTo: string;
}

export interface TeacherLoginResult {
  readonly userId: string;
  readonly email: string;
  readonly redirectTo: string;
}

export interface TeacherLogoutResult {
  readonly redirectTo: "/login";
}

export interface PasswordResetResult {
  readonly message: string;
}

export interface AuthServiceDependencies {
  readonly getSupabaseClient?: () => Promise<SupabaseClient<Database>>;
  readonly isConfigured?: () => boolean;
  readonly supabaseUrl?: string;
  readonly checkHostReachability?: (hostname: string) => Promise<{
    readonly resolvable: boolean;
    readonly errorCode?: string;
  }>;
}

/**
 * Extracts a safe diagnostic string from an error object and its `.cause` chain
 * without ever reading or logging credentials, tokens, or form inputs.
 */
function extractSafeErrorDetails(err: unknown): {
  readonly message: string;
  readonly causeCode: string | null;
} {
  if (!err || typeof err !== "object") {
    return {
      message: typeof err === "string" ? err : "Authentication request failed.",
      causeCode: null,
    };
  }

  const record = err as Record<string, unknown>;
  const rawMessage =
    typeof record.message === "string" ? record.message : "Authentication error";

  let causeCode: string | null =
    typeof record.code === "string" ? record.code : null;

  const cause = record.cause ?? record.originalError;
  if (cause && typeof cause === "object") {
    const causeRecord = cause as Record<string, unknown>;
    if (!causeCode && typeof causeRecord.code === "string") {
      causeCode = causeRecord.code;
    }
    if (
      typeof causeRecord.message === "string" &&
      !rawMessage.includes(causeRecord.message)
    ) {
      return {
        message: `${rawMessage} (${causeRecord.message})`,
        causeCode,
      };
    }
  }

  return {
    message: rawMessage,
    causeCode,
  };
}

function getConfiguredSupabaseHostname(overrideUrl?: string): string | null {
  const candidate =
    overrideUrl?.trim() || process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  if (!candidate) {
    return null;
  }
  try {
    return new URL(candidate).hostname;
  } catch {
    return null;
  }
}

async function defaultCheckHostReachability(hostname: string): Promise<{
  readonly resolvable: boolean;
  readonly errorCode?: string;
}> {
  try {
    await dns.lookup(hostname);
    return { resolvable: true };
  } catch (err) {
    const code =
      err && typeof err === "object" && "code" in err && typeof err.code === "string"
        ? err.code
        : "ENOTFOUND";
    return { resolvable: false, errorCode: code };
  }
}

/**
 * Maps Supabase Auth errors and network/DNS failures to safe, actionable user messages.
 */
export async function normalizeSupabaseAuthError(
  rawError: unknown,
  deps: Pick<
    AuthServiceDependencies,
    "checkHostReachability" | "supabaseUrl"
  > = {}
): Promise<{
  readonly code: string;
  readonly message: string;
}> {
  const { message: rawMessage, causeCode } = extractSafeErrorDetails(rawError);
  const lower = rawMessage.toLowerCase();
  const normalizedCauseCode = (causeCode ?? "").toUpperCase();

  if (
    lower.includes("already registered") ||
    lower.includes("already exists") ||
    lower.includes("user_already_exists")
  ) {
    return {
      code: "ACCOUNT_ALREADY_EXISTS",
      message:
        "An account with this email address already exists. Please sign in instead.",
    };
  }

  if (
    lower.includes("invalid login credentials") ||
    lower.includes("invalid_credentials")
  ) {
    return {
      code: "INVALID_CREDENTIALS",
      message: "Invalid email or password. Please check your credentials.",
    };
  }

  if (lower.includes("email not confirmed")) {
    return {
      code: "EMAIL_NOT_CONFIRMED",
      message:
        "Please verify your email address using the confirmation link sent to your inbox.",
    };
  }

  if (lower.includes("database error saving new user")) {
    return {
      code: "DATABASE_TRIGGER_ERROR",
      message:
        "Database error while creating your teacher profile. Ensure the MariaQuiz SQL migrations have been applied in the Supabase SQL Editor.",
    };
  }

  if (
    lower.includes("rate limit") ||
    lower.includes("over_email_send_rate_limit") ||
    lower.includes("too many requests")
  ) {
    return {
      code: "RATE_LIMIT_EXCEEDED",
      message:
        "Too many authentication attempts or confirmation emails sent recently. Please wait a minute and try again.",
    };
  }

  if (lower.includes("invalid api key") || lower.includes("invalid apikey")) {
    return {
      code: "INVALID_SUPABASE_KEY",
      message:
        "Supabase rejected NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY. Please verify your publishable key in .env.local.",
    };
  }

  if (
    lower.includes("signups not allowed") ||
    lower.includes("signup_disabled")
  ) {
    return {
      code: "SIGNUP_DISABLED",
      message:
        "Email signups are disabled in your Supabase project settings. Enable Email provider signups in the Supabase Dashboard.",
    };
  }

  const isNetworkOrDnsFailure =
    lower.includes("fetch failed") ||
    lower.includes("enotfound") ||
    lower.includes("eai_again") ||
    lower.includes("econnrefused") ||
    lower.includes("etimedout") ||
    lower.includes("network") ||
    normalizedCauseCode === "ENOTFOUND" ||
    normalizedCauseCode === "EAI_AGAIN";

  if (isNetworkOrDnsFailure) {
    const hostname = getConfiguredSupabaseHostname(deps.supabaseUrl);

    if (
      lower.includes("enotfound") ||
      normalizedCauseCode === "ENOTFOUND"
    ) {
      return {
        code: "SUPABASE_HOST_UNRESOLVED",
        message: hostname
          ? `Unable to reach Supabase Auth because project hostname "${hostname}" could not be resolved via DNS (ENOTFOUND / NXDOMAIN). Verify in your Supabase Dashboard that the project is active (not paused or deleted) and that NEXT_PUBLIC_SUPABASE_URL in .env.local matches your active Project URL.`
          : "Unable to resolve the configured NEXT_PUBLIC_SUPABASE_URL hostname via DNS. Verify that your Supabase project is active and not paused.",
      };
    }

    // When `@supabase/auth-js` wraps a DNS error into a generic `"fetch failed"`,
    // check whether the configured Supabase hostname resolves via DNS.
    if (hostname) {
      const checkFn = deps.checkHostReachability ?? defaultCheckHostReachability;
      const dnsCheck = await checkFn(hostname);
      if (!dnsCheck.resolvable) {
        return {
          code: "SUPABASE_HOST_UNRESOLVED",
          message: `Unable to reach Supabase Auth because project hostname "${hostname}" could not be resolved via DNS (${dnsCheck.errorCode ?? "ENOTFOUND"} / NXDOMAIN). Verify in your Supabase Dashboard that the project is active (not paused or deleted) and that NEXT_PUBLIC_SUPABASE_URL in .env.local matches your active Project URL.`,
        };
      }
    }

    return {
      code: "SERVICE_UNAVAILABLE",
      message:
        "Unable to reach the authentication service. Please verify your network connection and Supabase project status.",
    };
  }

  return {
    code: "AUTH_ERROR",
    message: rawMessage || "An unexpected authentication error occurred.",
  };
}

/**
 * Registers a new Teacher account via Supabase Auth (`auth.signUp`).
 * Uses only public publishable credentials (`NEXT_PUBLIC_SUPABASE_URL` and
 * `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`) — never requires `SUPABASE_SECRET_KEY`.
 */
export async function signUpTeacher(
  input: TeacherSignupInput,
  deps: AuthServiceDependencies = {}
): Promise<ServiceResult<TeacherSignupResult>> {
  const parsed = teacherSignupSchema.safeParse(input);
  if (!parsed.success) {
    const fieldErrors = parsed.error.flatten().fieldErrors;
    const firstError =
      Object.values(fieldErrors).flat()[0] ??
      "Please correct the highlighted signup fields.";
    return {
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message: firstError,
        fieldErrors,
      },
    };
  }

  const configured = deps.isConfigured
    ? deps.isConfigured()
    : isSupabaseConfigured();
  if (!configured) {
    return {
      success: false,
      error: {
        code: "SUPABASE_NOT_CONFIGURED",
        message:
          "Supabase public environment variables (NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) are missing or invalid in .env.local.",
      },
    };
  }

  try {
    const supabase = deps.getSupabaseClient
      ? await deps.getSupabaseClient()
      : await createClient();

    const { fullName, email, password } = parsed.data;
    let appUrl = "http://localhost:3000";
    try {
      appUrl = resolveApplicationBaseUrl();
    } catch {
      appUrl = (
        process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000"
      ).replace(/\/+$/, "");
    }

    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        emailRedirectTo: `${appUrl}/login`,
        data: {
          full_name: fullName,
          role: "teacher",
        },
      },
    });

    if (error) {
      return {
        success: false,
        error: await normalizeSupabaseAuthError(error, deps),
      };
    }

    if (!data.user) {
      return {
        success: false,
        error: {
          code: "SIGNUP_FAILED",
          message: "Unable to create teacher account. Please try again.",
        },
      };
    }

    // Supabase returns an empty `identities` array when a user signs up with an
    // email that is already registered while email enumeration protection is active.
    if (
      Array.isArray(data.user.identities) &&
      data.user.identities.length === 0
    ) {
      return {
        success: false,
        error: {
          code: "ACCOUNT_ALREADY_EXISTS",
          message:
            "An account with this email address already exists. Please sign in instead.",
        },
      };
    }

    const requiresEmailConfirmation = !data.session;

    return {
      success: true,
      data: {
        userId: data.user.id,
        email: data.user.email ?? email,
        fullName,
        requiresEmailConfirmation,
        redirectTo: requiresEmailConfirmation ? "/login" : "/dashboard",
      },
    };
  } catch (err) {
    return {
      success: false,
      error: await normalizeSupabaseAuthError(err, deps),
    };
  }
}

/**
 * Authenticates a Teacher with email and password via Supabase Auth.
 * Uses only `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`.
 */
export async function signInTeacher(
  input: TeacherLoginInput,
  rawRedirectTo?: string | null,
  deps: AuthServiceDependencies = {}
): Promise<ServiceResult<TeacherLoginResult>> {
  const parsed = teacherLoginSchema.safeParse(input);
  if (!parsed.success) {
    const fieldErrors = parsed.error.flatten().fieldErrors;
    const firstError =
      Object.values(fieldErrors).flat()[0] ??
      "Please enter a valid email and password.";
    return {
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message: firstError,
        fieldErrors,
      },
    };
  }

  const configured = deps.isConfigured
    ? deps.isConfigured()
    : isSupabaseConfigured();
  if (!configured) {
    return {
      success: false,
      error: {
        code: "SUPABASE_NOT_CONFIGURED",
        message:
          "Supabase public environment variables (NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) are missing or invalid in .env.local.",
      },
    };
  }

  try {
    const supabase = deps.getSupabaseClient
      ? await deps.getSupabaseClient()
      : await createClient();

    const { email, password } = parsed.data;
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (error || !data.user) {
      return {
        success: false,
        error: await normalizeSupabaseAuthError(
          error ?? new Error("Invalid login credentials"),
          deps
        ),
      };
    }

    const safeRedirect = sanitizeRedirectPath(rawRedirectTo, "/dashboard");

    return {
      success: true,
      data: {
        userId: data.user.id,
        email: data.user.email ?? email,
        redirectTo: safeRedirect,
      },
    };
  } catch (err) {
    return {
      success: false,
      error: await normalizeSupabaseAuthError(err, deps),
    };
  }
}

/**
 * Signs out the current Teacher session and clears auth cookies.
 */
export async function signOutTeacher(
  deps: AuthServiceDependencies = {}
): Promise<ServiceResult<TeacherLogoutResult>> {
  const configured = deps.isConfigured
    ? deps.isConfigured()
    : isSupabaseConfigured();

  if (!configured) {
    return {
      success: true,
      data: { redirectTo: "/login" },
    };
  }

  try {
    const supabase = deps.getSupabaseClient
      ? await deps.getSupabaseClient()
      : await createClient();

    const { error } = await supabase.auth.signOut();
    if (error) {
      return {
        success: false,
        error: await normalizeSupabaseAuthError(error, deps),
      };
    }

    return {
      success: true,
      data: { redirectTo: "/login" },
    };
  } catch (err) {
    return {
      success: false,
      error: await normalizeSupabaseAuthError(err, deps),
    };
  }
}

/**
 * Initiates a password reset email for a Teacher account.
 */
export async function requestTeacherPasswordReset(
  input: ForgotPasswordInput,
  deps: AuthServiceDependencies = {}
): Promise<ServiceResult<PasswordResetResult>> {
  const parsed = forgotPasswordSchema.safeParse(input);
  if (!parsed.success) {
    const fieldErrors = parsed.error.flatten().fieldErrors;
    return {
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message:
          fieldErrors.email?.[0] ?? "Please enter a valid email address.",
        fieldErrors,
      },
    };
  }

  const configured = deps.isConfigured
    ? deps.isConfigured()
    : isSupabaseConfigured();
  if (!configured) {
    return {
      success: false,
      error: {
        code: "SUPABASE_NOT_CONFIGURED",
        message:
          "Supabase public environment variables (NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) are missing or invalid in .env.local.",
      },
    };
  }

  try {
    const supabase = deps.getSupabaseClient
      ? await deps.getSupabaseClient()
      : await createClient();

    let appUrl = "http://localhost:3000";
    try {
      appUrl = resolveApplicationBaseUrl();
    } catch {
      appUrl = (
        process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000"
      ).replace(/\/+$/, "");
    }
    const { error } = await supabase.auth.resetPasswordForEmail(
      parsed.data.email,
      {
        redirectTo: `${appUrl}/login`,
      }
    );

    if (error) {
      return {
        success: false,
        error: await normalizeSupabaseAuthError(error, deps),
      };
    }

    return {
      success: true,
      data: {
        message:
          "If an account exists for that email address, password recovery instructions have been sent.",
      },
    };
  } catch (err) {
    return {
      success: false,
      error: await normalizeSupabaseAuthError(err, deps),
    };
  }
}
