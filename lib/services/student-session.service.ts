import { cookies } from "next/headers";
import type { SupabaseClient } from "@supabase/supabase-js";

import { executeWithLoadBalancer } from "@/lib/backend/supabase-pool";
import {
  sessionMutex,
  snapshotCache,
  withConcurrencyRetry,
} from "@/lib/backend/synchronization";
import {
  createStudentSessionCredentials,
  hashStudentSessionToken,
  STUDENT_SESSION_COOKIE_NAME,
} from "@/lib/supabase/auth";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { verifyStudentSessionIsolation } from "@/lib/supabase/game-security";
import {
  studentJoinSessionSchema,
  studentSessionCookieSchema,
  type StudentJoinSessionInput,
  type StudentSessionCookiePayload,
} from "@/lib/validations/student.schema";
import type {
  Database,
  ServiceResult,
  StudentParticipantSession,
} from "@/types";

if (typeof window !== "undefined") {
  throw new Error(
    "Security Violation: lib/services/student-session.service.ts must only be executed on the server."
  );
}

const STUDENT_SESSION_MAX_AGE_SECONDS = 60 * 60 * 6; // 6 hours

export interface StudentCookieStore {
  get(name: string): { value: string } | undefined;
  set(
    name: string,
    value: string,
    options: {
      httpOnly: boolean;
      secure: boolean;
      sameSite: "lax" | "strict";
      path: string;
      maxAge: number;
    }
  ): void;
  delete(name: string): void;
}

export interface StudentSessionServiceDependencies {
  readonly getSupabaseClient?: () => Promise<SupabaseClient<Database>>;
  readonly getPrivilegedClient?: () => SupabaseClient<Database>;
  readonly getCookieStore?: () => Promise<StudentCookieStore>;
  readonly isConfigured?: () => boolean;
  readonly isProduction?: boolean;
}

/**
 * Builds secure HTTP-only cookie attributes for student participant sessions.
 */
export function buildStudentSessionCookieOptions(
  isProduction = process.env.NODE_ENV === "production"
) {
  return {
    httpOnly: true,
    secure: isProduction,
    sameSite: "lax" as const,
    path: "/",
    maxAge: STUDENT_SESSION_MAX_AGE_SECONDS,
  };
}

/**
 * Registers an accountless student participant into an active/lobby game session
 * using a 6-digit Game PIN and validated nickname.
 *
 * Security design:
 * 1. Generates a 256-bit cryptographically random `rawToken`.
 * 2. Stores ONLY the SHA-256 `tokenHash` in `public.game_participants.session_token_hash`.
 * 3. Stores the original `rawToken` exclusively in an HTTP-only, SameSite=Lax,
 *    Secure (in production) cookie.
 */
export async function registerStudentParticipantSession(
  input: StudentJoinSessionInput,
  deps: StudentSessionServiceDependencies = {}
): Promise<ServiceResult<StudentParticipantSession>> {
  const parsed = studentJoinSessionSchema.safeParse(input);
  if (!parsed.success) {
    const fieldErrors = parsed.error.flatten().fieldErrors;
    const firstError =
      Object.values(fieldErrors).flat()[0] ??
      "Please provide a valid 6-digit Game PIN and nickname.";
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
        message: "Supabase environment variables are not configured.",
      },
    };
  }

  const { gamePin, nickname } = parsed.data;
  const { rawToken, tokenHash } = createStudentSessionCredentials();
  const joinLockKey = `join:${gamePin}:${nickname.trim().toLowerCase()}`;

  try {
    return await sessionMutex.runExclusive(joinLockKey, async () => {
      const { data, error } = await withConcurrencyRetry(async () => {
        if (deps.getSupabaseClient) {
          const supabase = await deps.getSupabaseClient();
          const res = await supabase.rpc("register_student_participant", {
            p_game_pin: gamePin,
            p_nickname: nickname,
            p_token_hash: tokenHash,
          });
          if (
            res.error &&
            (res.error.code === "40001" || res.error.code === "40P01")
          ) {
            throw res.error;
          }
          return res;
        }

        return executeWithLoadBalancer("write", async (client) => {
          const res = await client.rpc("register_student_participant", {
            p_game_pin: gamePin,
            p_nickname: nickname,
            p_token_hash: tokenHash,
          });
          if (
            res.error &&
            (res.error.code === "40001" ||
              res.error.code === "40P01" ||
              res.error.code === "53300" ||
              res.error.code === "57P03")
          ) {
            throw res.error;
          }
          return res;
        });
      });

      if (error) {
        const lower = error.message.toLowerCase();
        if (
          lower.includes("already taken") ||
          lower.includes("uq_game_participants_session_nickname") ||
          lower.includes("idx_game_participants_session_lower_nickname") ||
          error.code === "23505"
        ) {
          return {
            success: false,
            error: {
              code: "DUPLICATE_NICKNAME",
              message:
                "That nickname is already taken in this game session. Please choose another nickname.",
            },
          };
        }

        if (lower.includes("no active game session")) {
          return {
            success: false,
            error: {
              code: "SESSION_NOT_FOUND",
              message: "No active game session was found for that 6-digit PIN.",
            },
          };
        }

        return {
          success: false,
          error: {
            code: "STUDENT_JOIN_FAILED",
            message: error.message,
          },
        };
      }

      const row = Array.isArray(data) ? data[0] : null;
      if (!row) {
        return {
          success: false,
          error: {
            code: "STUDENT_JOIN_FAILED",
            message: "Unable to initialize participant session.",
          },
        };
      }

      // Invalidate cached lobby/roster snapshots so projector & teacher see the join immediately
      snapshotCache.invalidate(`projector:${row.session_id}`);
      snapshotCache.invalidate(`teacher:${row.session_id}`);
      snapshotCache.invalidatePrefix(`student:${row.session_id}:`);

      const cookiePayload: StudentSessionCookiePayload = {
        participantId: row.participant_id,
        sessionId: row.session_id,
        gamePin: row.game_pin,
        nickname: row.nickname,
        rawToken,
        role: "student",
        joinedAt: row.joined_at,
      };

      const cookieStore = deps.getCookieStore
        ? await deps.getCookieStore()
        : ((await cookies()) as unknown as StudentCookieStore);

      cookieStore.set(
        STUDENT_SESSION_COOKIE_NAME,
        JSON.stringify(cookiePayload),
        buildStudentSessionCookieOptions(deps.isProduction)
      );

      return {
        success: true,
        data: {
          participantId: row.participant_id,
          sessionId: row.session_id,
          gamePin: row.game_pin,
          nickname: row.nickname,
          tokenHash,
          role: "student",
          joinedAt: row.joined_at,
        },
      };
    });
  } catch (err) {
    const rawMsg =
      err instanceof Error ? err.message : "Failed to join game session.";
    return {
      success: false,
      error: {
        code: "STUDENT_SESSION_ERROR",
        message: rawMsg,
      },
    };
  }
}

/**
 * Validates the current student participant session on every protected student
 * operation. Prevents participant impersonation and cross-session token replay:
 * 1. Reads the original `rawToken` from the HTTP-only cookie.
 * 2. Computes `SHA-256(rawToken)` on the server.
 * 3. Compares the computed hash and session/participant IDs against the stored
 *    `public.game_participants` record using constant-time comparison.
 */
export async function validateProtectedStudentOperation(
  params: {
    readonly targetSessionId: string;
    readonly targetParticipantId: string;
  },
  deps: StudentSessionServiceDependencies = {}
): Promise<ServiceResult<StudentParticipantSession>> {
  try {
    const cookieStore = deps.getCookieStore
      ? await deps.getCookieStore()
      : ((await cookies()) as unknown as StudentCookieStore);

    const rawCookie = cookieStore.get(STUDENT_SESSION_COOKIE_NAME)?.value;
    if (!rawCookie) {
      return {
        success: false,
        error: {
          code: "STUDENT_UNAUTHORIZED",
          message: "Missing student participant session cookie.",
        },
      };
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawCookie);
    } catch {
      return {
        success: false,
        error: {
          code: "INVALID_SESSION_COOKIE",
          message: "Malformed student session cookie.",
        },
      };
    }

    const cookieResult = studentSessionCookieSchema.safeParse(parsedJson);
    if (!cookieResult.success) {
      return {
        success: false,
        error: {
          code: "INVALID_SESSION_COOKIE",
          message: "Invalid student participant session payload.",
        },
      };
    }

    const cookieData = cookieResult.data;
    const computedTokenHash = hashStudentSessionToken(cookieData.rawToken);

    // Immediately reject if the cookie belongs to a different session or participant
    if (
      cookieData.sessionId !== params.targetSessionId ||
      cookieData.participantId !== params.targetParticipantId
    ) {
      return {
        success: false,
        error: {
          code: "FORBIDDEN_IMPERSONATION",
          message:
            "Security Violation: Participant session does not match target participant or game session.",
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
          message: "Supabase environment variables are not configured.",
        },
      };
    }

    if (deps.getPrivilegedClient) {
      const privilegedClient = deps.getPrivilegedClient();
      const { data: participantRecord, error: dbError } = await privilegedClient
        .from("game_participants")
        .select("id, session_id, nickname, session_token_hash, joined_at")
        .eq("id", params.targetParticipantId)
        .eq("session_id", params.targetSessionId)
        .maybeSingle();

      if (dbError || !participantRecord) {
        return {
          success: false,
          error: {
            code: "PARTICIPANT_NOT_FOUND",
            message: "Participant session record not found.",
          },
        };
      }

      const isIsolatedAndValid = verifyStudentSessionIsolation({
        targetSessionId: params.targetSessionId,
        targetParticipantId: params.targetParticipantId,
        storedSessionId: participantRecord.session_id,
        storedParticipantId: participantRecord.id,
        storedTokenHash: participantRecord.session_token_hash,
        providedTokenHash: computedTokenHash,
      });

      if (!isIsolatedAndValid) {
        return {
          success: false,
          error: {
            code: "INVALID_PARTICIPANT_TOKEN",
            message:
              "Unauthorized: Participant session token verification failed.",
          },
        };
      }

      return {
        success: true,
        data: {
          participantId: participantRecord.id,
          sessionId: participantRecord.session_id,
          gamePin: cookieData.gamePin,
          nickname: participantRecord.nickname,
          tokenHash: computedTokenHash,
          role: "student",
          joinedAt: participantRecord.joined_at,
        },
      };
    }

    // Use the PostgreSQL SECURITY DEFINER RPC `verify_student_participant_token`
    // so student verification never requires SUPABASE_SECRET_KEY in `.env.local`.
    const { data: rpcRows, error: rpcError } = deps.getSupabaseClient
      ? await (await deps.getSupabaseClient()).rpc(
          "verify_student_participant_token",
          {
            p_session_id: params.targetSessionId,
            p_participant_id: params.targetParticipantId,
            p_token_hash: computedTokenHash,
          }
        )
      : await executeWithLoadBalancer("read", (client) =>
          Promise.resolve(
            client.rpc("verify_student_participant_token", {
              p_session_id: params.targetSessionId,
              p_participant_id: params.targetParticipantId,
              p_token_hash: computedTokenHash,
            })
          )
        );

    const verifiedRow = Array.isArray(rpcRows) ? rpcRows[0] : null;
    if (rpcError || !verifiedRow) {
      return {
        success: false,
        error: {
          code: "INVALID_PARTICIPANT_TOKEN",
          message:
            rpcError?.message ??
            "Unauthorized: Participant session token verification failed.",
        },
      };
    }

    return {
      success: true,
      data: {
        participantId: verifiedRow.participant_id,
        sessionId: verifiedRow.session_id,
        gamePin: cookieData.gamePin,
        nickname: verifiedRow.nickname,
        tokenHash: computedTokenHash,
        role: "student",
        joinedAt: verifiedRow.joined_at,
      },
    };
  } catch (err) {
    const rawMsg =
      err instanceof Error
        ? err.message
        : "Student session validation failed.";
    return {
      success: false,
      error: {
        code: "STUDENT_VALIDATION_ERROR",
        message: rawMsg,
      },
    };
  }
}

/**
 * Clears the HTTP-only student participant session cookie.
 */
export async function clearStudentParticipantSession(
  deps: StudentSessionServiceDependencies = {}
): Promise<void> {
  const cookieStore = deps.getCookieStore
    ? await deps.getCookieStore()
    : ((await cookies()) as unknown as StudentCookieStore);
  cookieStore.delete(STUDENT_SESSION_COOKIE_NAME);
}

/**
 * Reads the HTTP-only student session cookie and returns the parsed payload
 * if it matches the requested `sessionId` (or any session if `sessionId` is omitted).
 */
export async function getActiveStudentCookiePayload(
  targetSessionId?: string,
  deps: StudentSessionServiceDependencies = {}
): Promise<StudentSessionCookiePayload | null> {
  try {
    const cookieStore = deps.getCookieStore
      ? await deps.getCookieStore()
      : ((await cookies()) as unknown as StudentCookieStore);

    const rawCookie = cookieStore.get(STUDENT_SESSION_COOKIE_NAME)?.value;
    if (!rawCookie) return null;

    const parsedJson = JSON.parse(rawCookie);
    const cookieResult = studentSessionCookieSchema.safeParse(parsedJson);
    if (!cookieResult.success) return null;

    if (targetSessionId && cookieResult.data.sessionId !== targetSessionId) {
      return null;
    }

    return cookieResult.data;
  } catch {
    return null;
  }
}


