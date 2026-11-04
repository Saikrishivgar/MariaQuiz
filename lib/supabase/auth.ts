import crypto from "node:crypto";
import { cookies } from "next/headers";

import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createClient } from "@/lib/supabase/server";
import {
  gamePinSchema,
  studentNicknameSchema,
  studentSessionCookieSchema,
} from "@/lib/validations/student.schema";
import type { AuthenticatedTeacher, StudentParticipantSession } from "@/types";

if (typeof window !== "undefined") {
  throw new Error(
    "Security Violation: lib/supabase/auth.ts is a server-only authentication module."
  );
}

export const STUDENT_SESSION_COOKIE_NAME = "mariaquiz_student_session";

/**
 * Validates a 6-digit numeric game PIN used by students to join a live quiz.
 */
export function isValidGamePin(pin: string): boolean {
  return gamePinSchema.safeParse(pin).success;
}

/**
 * Generates a cryptographically random student session token and its SHA-256 hash.
 */
export function createStudentSessionCredentials(): {
  readonly rawToken: string;
  readonly tokenHash: string;
} {
  const rawToken = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashStudentSessionToken(rawToken);
  return { rawToken, tokenHash };
}

/**
 * Computes the deterministic SHA-256 hex digest of a student session token.
 */
export function hashStudentSessionToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

/**
 * Sanitizes and validates a student nickname for a game session.
 */
export function sanitizeStudentNickname(rawNickname: string): {
  readonly valid: boolean;
  readonly nickname: string;
  readonly error?: string;
} {
  const cleaned = rawNickname.trim().replace(/\s+/g, " ");
  const result = studentNicknameSchema.safeParse(rawNickname);

  if (!result.success) {
    return {
      valid: false,
      nickname: cleaned.slice(0, 24),
      error: result.error.issues[0]?.message ?? "Invalid nickname.",
    };
  }

  return {
    valid: true,
    nickname: result.data,
  };
}

/**
 * Retrieves the currently authenticated Teacher via Supabase Auth.
 * Uses `supabase.auth.getUser()` to verify the JWT with the Supabase Auth server.
 * Returns `null` if unauthenticated or if Supabase is not yet configured.
 */
export async function getAuthenticatedTeacher(): Promise<AuthenticatedTeacher | null> {
  if (!isSupabaseConfigured()) {
    return null;
  }

  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user || !user.email) {
    return null;
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select(
      "id, email, full_name, role, institution, avatar_url, created_at, updated_at"
    )
    .eq("id", user.id)
    .maybeSingle();

  if (profile && profile.role !== "teacher") {
    return null;
  }

  return {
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
  };
}

/**
 * Asserts that the current request is performed by an authenticated Teacher.
 * Throws an authorization error for protected server-side teacher actions.
 */
export async function requireAuthenticatedTeacher(): Promise<AuthenticatedTeacher> {
  const teacher = await getAuthenticatedTeacher();

  if (!teacher) {
    throw new Error("Unauthorized: Teacher authentication is required.");
  }

  return teacher;
}

/**
 * Reads the isolated student game participation session from an HTTP-only cookie.
 * Computes `tokenHash` on the server from the cookie's `rawToken` so the raw token
 * is never persisted in the database.
 */
export async function getStudentParticipantSession(): Promise<StudentParticipantSession | null> {
  const cookieStore = await cookies();
  const rawCookie = cookieStore.get(STUDENT_SESSION_COOKIE_NAME)?.value;

  if (!rawCookie) {
    return null;
  }

  try {
    const parsedJson: unknown = JSON.parse(rawCookie);
    const validated = studentSessionCookieSchema.safeParse(parsedJson);
    if (!validated.success) {
      return null;
    }

    const { participantId, sessionId, gamePin, nickname, rawToken, joinedAt } =
      validated.data;

    return {
      participantId,
      sessionId,
      gamePin,
      nickname,
      tokenHash: hashStudentSessionToken(rawToken),
      role: "student",
      joinedAt,
    };
  } catch {
    return null;
  }
}
