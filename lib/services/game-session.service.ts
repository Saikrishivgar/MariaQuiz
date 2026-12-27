import crypto from "node:crypto";
import { cookies } from "next/headers";
import type { SupabaseClient } from "@supabase/supabase-js";

import { executeWithLoadBalancer } from "@/lib/backend/supabase-pool";
import {
  sessionMutex,
  snapshotCache,
  snapshotSingleflight,
  withConcurrencyRetry,
} from "@/lib/backend/synchronization";
import {
  hashStudentSessionToken,
  STUDENT_SESSION_COOKIE_NAME,
} from "@/lib/supabase/auth";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import {
  sanitizeQuestionForStudent,
  verifyTeacherOwnership,
} from "@/lib/supabase/game-security";
import { createClient } from "@/lib/supabase/server";
import type { StudentCookieStore } from "@/lib/services/student-session.service";
import {
  createGameSessionSchema,
  participantIdSchema,
  saveExamDraftAnswerSchema,
  sessionIdSchema,
  submitExamSessionSchema,
  submitLiveAnswerSchema,
  type CreateGameSessionInput,
  type SaveExamDraftAnswerInput,
  type SubmitExamSessionInput,
  type SubmitLiveAnswerInput,
} from "@/lib/validations/game-session.schema";
import { studentSessionCookieSchema } from "@/lib/validations/student.schema";
import type {
  AnswerEvaluationResult,
  ClosedQuestionReveal,
  Database,
  ExamSubmissionResult,
  GameSessionRecord,
  LeaderboardEntry,
  ParticipantRecord,
  ProjectorSessionSnapshot,
  QuestionOption,
  QuestionPhase,
  QuizQuestionRecord,
  SanitizedQuestion,
  ServiceResult,
  StudentExamQuestionItem,
  StudentGameplaySnapshot,
  TeacherHostedSessionDetail,
} from "@/types";

const PROJECTOR_CACHE_TTL_MS = 600;

/**
 * Invalidates cached snapshot entries for a game session after any state,
 * roster, or answer mutation so readers observe fresh data immediately.
 */
export function invalidateSessionSnapshots(sessionId: string): void {
  snapshotCache.invalidate(`projector:${sessionId}`);
  snapshotCache.invalidate(`teacher:${sessionId}`);
  snapshotCache.invalidatePrefix(`student:${sessionId}:`);
}

function throwIfTransientPgError(
  error: { readonly code?: string } | null | undefined
): void {
  if (!error?.code) return;
  const code = error.code.toUpperCase();
  if (
    code === "40001" ||
    code === "40P01" ||
    code === "53300" ||
    code === "57P03"
  ) {
    throw error;
  }
}

export interface SessionControlConcurrencyOptions {
  readonly expectedQuestionIndex?: number;
  readonly expectedPhase?: QuestionPhase;
}

if (typeof window !== "undefined") {
  throw new Error(
    "Security Violation: lib/services/game-session.service.ts must only be executed on the server."
  );
}

export interface GameSessionServiceDependencies {
  readonly getSupabaseClient?: () => Promise<SupabaseClient<Database>>;
  readonly getCookieStore?: () => Promise<StudentCookieStore>;
  readonly isConfigured?: () => boolean;
  readonly now?: () => Date;
  readonly generatePin?: () => string;
}

const PHASE7_SCHEMA_ERROR_KEYWORDS = [
  "exam_duration_seconds",
  "session_type",
  "question_phase",
  "question_time_limit_override_seconds",
  "speed_bonus_enabled",
  "question_deadline_at",
  "exam_deadline_at",
  "has_submitted_exam",
  "submitted_exam_at",
  "verify_student_participant_token",
  "save_exam_draft_answer",
  "submit_exam_session",
  "get_student_exam_questions",
  "get_closed_question_reveal",
  "get_public_session_overview",
  "get_student_current_question_submission",
] as const;

export function normalizeGameSessionDatabaseError(
  rawError: { readonly message?: string; readonly code?: string } | null | undefined,
  fallbackCode: string,
  fallbackMessage: string
): { readonly code: string; readonly message: string } {
  const rawMessage = rawError?.message?.trim() || fallbackMessage;
  const rawCode = rawError?.code?.trim().toUpperCase() ?? "";
  const lower = rawMessage.toLowerCase();

  const isMissingPhase7SchemaOrCache =
    rawCode === "PGRST204" ||
    rawCode === "PGRST202" ||
    lower.includes("schema cache") ||
    (PHASE7_SCHEMA_ERROR_KEYWORDS.some((kw) => lower.includes(kw)) &&
      (lower.includes("could not find") ||
        lower.includes("does not exist") ||
        lower.includes("column") ||
        lower.includes("function")));

  if (isMissingPhase7SchemaOrCache) {
    return {
      code: "DATABASE_MIGRATION_REQUIRED",
      message:
        "Database schema update required: the Phase 7 migration (supabase/migrations/20261103000400_phase7_live_multiplayer_and_exam_engine.sql) has not been applied to your Supabase project yet (or the PostgREST schema cache needs reloading via `NOTIFY pgrst, 'reload schema';`). Run the Phase 7 SQL migration in the Supabase SQL Editor and retry.",
    };
  }

  return {
    code: fallbackCode,
    message: rawMessage,
  };
}

/**
 * Generates a 6-digit numeric Game PIN (`100000`..`999999`).
 */
export function generateSixDigitPin(): string {
  const num = crypto.randomInt(100000, 1000000);
  return String(num);
}

/**
 * Pure leaderboard ranking calculator.
 * Orders participants by `score DESC`, `correctCount DESC`, `joinedAt ASC`.
 */
export function computeRankedLeaderboard(
  participants: readonly Pick<
    ParticipantRecord,
    "id" | "nickname" | "score" | "streak" | "correctCount" | "hasSubmittedExam" | "joinedAt"
  >[]
): readonly LeaderboardEntry[] {
  const sorted = [...participants].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.correctCount !== a.correctCount) return b.correctCount - a.correctCount;
    return new Date(a.joinedAt).getTime() - new Date(b.joinedAt).getTime();
  });

  return sorted.map((p, idx) => ({
    participantId: p.id,
    nickname: p.nickname,
    score: p.score,
    streak: p.streak,
    correctCount: p.correctCount,
    hasSubmittedExam: p.hasSubmittedExam,
    rank: idx + 1,
  }));
}

function parseOptionsJson(raw: unknown): readonly QuestionOption[] {
  if (!Array.isArray(raw)) return [];
  const list: QuestionOption[] = [];
  for (const item of raw) {
    if (
      item &&
      typeof item === "object" &&
      "id" in item &&
      "text" in item &&
      typeof item.id === "string" &&
      typeof item.text === "string"
    ) {
      list.push({ id: item.id, text: item.text });
    }
  }
  return list;
}

function parseOptionCountsJson(raw: unknown): Readonly<Record<string, number>> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const counts: Record<string, number> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    const num = Number(val);
    if (!Number.isNaN(num) && num >= 0) {
      counts[key] = num;
    }
  }
  return counts;
}

type SessionRow = Database["public"]["Tables"]["game_sessions"]["Row"];
type QuestionRow = Database["public"]["Tables"]["questions"]["Row"];

function mapSessionRow(
  row: SessionRow,
  quizTitle: string,
  totalQuestions: number
): GameSessionRecord {
  return {
    id: row.id,
    quizId: row.quiz_id,
    quizTitle,
    totalQuestions,
    classroomId: row.classroom_id ?? null,
    hostTeacherId: row.host_teacher_id,
    gamePin: row.game_pin,
    sessionType: row.session_type ?? "live_competition",
    mode: row.mode ?? "individual",
    status: row.status,
    questionPhase: row.question_phase ?? "waiting",
    currentQuestionIndex: row.current_question_index,
    questionTimeLimitOverrideSeconds:
      row.question_time_limit_override_seconds ?? null,
    speedBonusEnabled: Boolean(row.speed_bonus_enabled ?? true),
    examDurationSeconds: row.exam_duration_seconds ?? 1800,
    questionStartedAt: row.question_started_at ?? null,
    questionDeadlineAt: row.question_deadline_at ?? null,
    examDeadlineAt: row.exam_deadline_at ?? null,
    allowLateJoin: Boolean(row.allow_late_join),
    startedAt: row.started_at ?? null,
    endedAt: row.ended_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapParticipantRow(
  row: Omit<
    Database["public"]["Tables"]["game_participants"]["Row"],
    "session_token_hash"
  >
): ParticipantRecord {
  return {
    id: row.id,
    sessionId: row.session_id,
    nickname: row.nickname,
    score: row.score ?? 0,
    streak: row.streak ?? 0,
    correctCount: row.correct_count ?? 0,
    isConnected: Boolean(row.is_connected),
    hasSubmittedExam: Boolean(row.has_submitted_exam),
    submittedExamAt: row.submitted_exam_at ?? null,
    joinedAt: row.joined_at,
    lastSeenAt: row.last_seen_at,
  };
}

function mapQuestionRow(row: QuestionRow): QuizQuestionRecord {
  return {
    id: row.id,
    quizId: row.quiz_id,
    orderIndex: row.order_index,
    questionType: row.question_type,
    questionText: row.question_text,
    mediaUrl: row.media_url ?? null,
    options: parseOptionsJson(row.options),
    correctOptionId: row.correct_option_id,
    explanation: row.explanation ?? null,
    timeLimitSeconds: row.time_limit_seconds,
    points: row.points,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function resolveAuthenticatedTeacherId(
  supabase: SupabaseClient<Database>
): Promise<ServiceResult<string>> {
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user || !user.id) {
    return {
      success: false,
      error: {
        code: "UNAUTHORIZED",
        message: "You must be signed in as a teacher to host or manage sessions.",
      },
    };
  }

  const userRole = user.user_metadata?.role;
  if (userRole && userRole !== "teacher") {
    return {
      success: false,
      error: {
        code: "FORBIDDEN_ROLE",
        message: "Access denied: teacher privileges are required.",
      },
    };
  }

  return {
    success: true,
    data: user.id,
  };
}

/**
 * Generates a unique 6-digit PIN that is not currently used by any active/lobby/paused session.
 */
async function allocateUniqueGamePin(
  supabase: SupabaseClient<Database>,
  pinGenerator: () => string = generateSixDigitPin
): Promise<string> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const candidate = pinGenerator();
    const { data: existing } = await supabase
      .from("game_sessions")
      .select("id")
      .eq("game_pin", candidate)
      .in("status", ["lobby", "active", "paused"])
      .maybeSingle();

    if (!existing) {
      return candidate;
    }
  }
  return pinGenerator();
}

/**
 * Lists recent and active game sessions hosted by the authenticated teacher.
 */
export async function listTeacherGameSessions(
  deps: GameSessionServiceDependencies = {}
): Promise<ServiceResult<readonly GameSessionRecord[]>> {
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

    const authResult = await resolveAuthenticatedTeacherId(supabase);
    if (!authResult.success) return authResult;
    const teacherId = authResult.data;

    const { data: sessionsData, error: sessionsError } = await supabase
      .from("game_sessions")
      .select("*")
      .eq("host_teacher_id", teacherId)
      .order("created_at", { ascending: false })
      .limit(25);

    if (sessionsError) {
      return {
        success: false,
        error: normalizeGameSessionDatabaseError(
          sessionsError,
          "SESSIONS_FETCH_FAILED",
          "Unable to fetch game sessions."
        ),
      };
    }

    const safeSessions = (sessionsData ?? []).filter((row) =>
      verifyTeacherOwnership({
        authenticatedTeacherId: teacherId,
        resourceOwnerTeacherId: row.host_teacher_id,
      })
    );

    const quizIds = Array.from(new Set(safeSessions.map((s) => s.quiz_id)));
    const quizTitleById = new Map<string, string>();
    const questionCountByQuizId = new Map<string, number>();

    if (quizIds.length > 0) {
      const { data: quizzesData } = await supabase
        .from("quizzes")
        .select("id, title")
        .in("id", quizIds);

      for (const q of quizzesData ?? []) {
        quizTitleById.set(q.id, q.title);
      }

      const { data: questionsData } = await supabase
        .from("questions")
        .select("id, quiz_id")
        .in("quiz_id", quizIds);

      for (const qRow of questionsData ?? []) {
        questionCountByQuizId.set(
          qRow.quiz_id,
          (questionCountByQuizId.get(qRow.quiz_id) ?? 0) + 1
        );
      }
    }

    return {
      success: true,
      data: safeSessions.map((row) =>
        mapSessionRow(
          row,
          quizTitleById.get(row.quiz_id) ?? "Assessment Session",
          questionCountByQuizId.get(row.quiz_id) ?? 0
        )
      ),
    };
  } catch (err) {
    const rawMsg =
      err instanceof Error ? err.message : "Failed to load game sessions.";
    return {
      success: false,
      error: {
        code: "SESSION_SERVICE_ERROR",
        message: rawMsg,
      },
    };
  }
}

/**
 * Creates a new Live Competition or Exam Mode session from a published teacher-owned quiz.
 */
export async function createGameSession(
  input: CreateGameSessionInput,
  deps: GameSessionServiceDependencies = {}
): Promise<ServiceResult<GameSessionRecord>> {
  const parsed = createGameSessionSchema.safeParse(input);
  if (!parsed.success) {
    const fieldErrors = parsed.error.flatten().fieldErrors;
    const firstError =
      Object.values(fieldErrors).flat()[0] ??
      "Invalid game session configuration.";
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

  try {
    const supabase = deps.getSupabaseClient
      ? await deps.getSupabaseClient()
      : await createClient();

    const authResult = await resolveAuthenticatedTeacherId(supabase);
    if (!authResult.success) return authResult;
    const teacherId = authResult.data;

    // 1. Verify the quiz exists, belongs to this teacher, and is published
    const { data: quiz, error: quizError } = await supabase
      .from("quizzes")
      .select("id, teacher_id, classroom_id, title, is_published")
      .eq("id", parsed.data.quizId)
      .maybeSingle();

    if (quizError || !quiz) {
      return {
        success: false,
        error: {
          code: "QUIZ_NOT_FOUND",
          message: quizError?.message ?? "Selected quiz was not found.",
        },
      };
    }

    if (
      !verifyTeacherOwnership({
        authenticatedTeacherId: teacherId,
        resourceOwnerTeacherId: quiz.teacher_id,
      })
    ) {
      return {
        success: false,
        error: {
          code: "FORBIDDEN_OWNERSHIP_MISMATCH",
          message: "Unauthorized: You can only host sessions for your own quizzes.",
        },
      };
    }

    if (!quiz.is_published) {
      return {
        success: false,
        error: {
          code: "QUIZ_NOT_PUBLISHED",
          message:
            "Only published quizzes can be hosted. Please publish the quiz first.",
        },
      };
    }

    // 2. Verify the quiz contains at least 1 question
    const { data: questionsData } = await supabase
      .from("questions")
      .select("id")
      .eq("quiz_id", quiz.id);

    const totalQuestions = (questionsData ?? []).length;
    if (totalQuestions === 0) {
      return {
        success: false,
        error: {
          code: "QUIZ_EMPTY",
          message: "Cannot start a session for a quiz with 0 questions.",
        },
      };
    }

    const sessionType = parsed.data.sessionType;
    // Speed bonus defaults to true in Live Competition and false in Exam Mode
    const speedBonusEnabled =
      parsed.data.speedBonusEnabled !== undefined
        ? parsed.data.speedBonusEnabled
        : sessionType === "live_competition";

    // Retry up to 5 times if concurrent session creation collides on the active 6-digit PIN
    let created: SessionRow | null = null;
    let insertError: { readonly message?: string; readonly code?: string } | null =
      null;

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const gamePin = await allocateUniqueGamePin(supabase, deps.generatePin);
      const insertRes = await supabase
        .from("game_sessions")
        .insert({
          quiz_id: quiz.id,
          classroom_id: parsed.data.classroomId ?? quiz.classroom_id ?? null,
          host_teacher_id: teacherId,
          game_pin: gamePin,
          session_type: sessionType,
          mode: parsed.data.mode,
          status: "lobby",
          question_phase: "waiting",
          current_question_index: 0,
          question_time_limit_override_seconds:
            parsed.data.questionTimeLimitOverrideSeconds,
          speed_bonus_enabled: speedBonusEnabled,
          exam_duration_seconds: parsed.data.examDurationSeconds,
          allow_late_join: parsed.data.allowLateJoin,
        })
        .select("*")
        .single();

      if (!insertRes.error && insertRes.data) {
        created = insertRes.data;
        insertError = null;
        break;
      }

      insertError = insertRes.error;
      if (insertRes.error?.code !== "23505") {
        break;
      }
    }

    if (insertError || !created) {
      return {
        success: false,
        error: normalizeGameSessionDatabaseError(
          insertError,
          "SESSION_CREATE_FAILED",
          "Unable to create game session."
        ),
      };
    }

    return {
      success: true,
      data: mapSessionRow(created, quiz.title, totalQuestions),
    };
  } catch (err) {
    const rawMsg =
      err instanceof Error ? err.message : "Failed to create game session.";
    return {
      success: false,
      error: {
        code: "SESSION_SERVICE_ERROR",
        message: rawMsg,
      },
    };
  }
}

/**
 * Retrieves the complete Teacher Hosting Console state for a session.
 */
export async function getTeacherHostedSessionDetail(
  sessionId: string,
  deps: GameSessionServiceDependencies = {}
): Promise<ServiceResult<TeacherHostedSessionDetail>> {
  const idParsed = sessionIdSchema.safeParse(sessionId);
  if (!idParsed.success) {
    return {
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message: idParsed.error.issues[0]?.message ?? "Invalid session ID.",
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

  try {
    const supabase = deps.getSupabaseClient
      ? await deps.getSupabaseClient()
      : await createClient();

    const authResult = await resolveAuthenticatedTeacherId(supabase);
    if (!authResult.success) return authResult;
    const teacherId = authResult.data;

    const { data: sessionRow, error: sessionError } = await supabase
      .from("game_sessions")
      .select("*")
      .eq("id", idParsed.data)
      .maybeSingle();

    if (sessionError || !sessionRow) {
      return {
        success: false,
        error: normalizeGameSessionDatabaseError(
          sessionError,
          "SESSION_NOT_FOUND",
          "Game session not found."
        ),
      };
    }

    if (
      !verifyTeacherOwnership({
        authenticatedTeacherId: teacherId,
        resourceOwnerTeacherId: sessionRow.host_teacher_id,
      })
    ) {
      return {
        success: false,
        error: {
          code: "FORBIDDEN_OWNERSHIP_MISMATCH",
          message:
            "Unauthorized: You cannot manage a session hosted by another teacher.",
        },
      };
    }

    const [quizRes, questionsRes, participantsRes] = await Promise.all([
      supabase
        .from("quizzes")
        .select("id, title")
        .eq("id", sessionRow.quiz_id)
        .maybeSingle(),
      supabase
        .from("questions")
        .select("*")
        .eq("quiz_id", sessionRow.quiz_id)
        .order("order_index", { ascending: true }),
      supabase
        .from("game_participants")
        .select(
          "id, session_id, nickname, score, streak, correct_count, is_connected, has_submitted_exam, submitted_exam_at, joined_at, last_seen_at"
        )
        .eq("session_id", sessionRow.id)
        .order("score", { ascending: false }),
    ]);

    const questions = (questionsRes.data ?? []).map(mapQuestionRow);
    const participants = (participantsRes.data ?? []).map(mapParticipantRow);
    const leaderboard = computeRankedLeaderboard(participants);

    const activeQuestion =
      questions.find(
        (q) => q.orderIndex === sessionRow.current_question_index
      ) ??
      questions[sessionRow.current_question_index] ??
      null;

    let currentQuestionAnsweredCount = 0;
    const optionCounts: Record<string, number> = {};

    if (activeQuestion) {
      const { data: answersData } = await supabase
        .from("answers")
        .select("selected_option_id")
        .eq("session_id", sessionRow.id)
        .eq("question_id", activeQuestion.id);

      const answerList = answersData ?? [];
      currentQuestionAnsweredCount = answerList.length;
      for (const a of answerList) {
        optionCounts[a.selected_option_id] =
          (optionCounts[a.selected_option_id] ?? 0) + 1;
      }
    }

    const currentQuestionReveal: ClosedQuestionReveal | null = activeQuestion
      ? {
          questionId: activeQuestion.id,
          orderIndex: activeQuestion.orderIndex,
          correctOptionId: activeQuestion.correctOptionId,
          explanation: activeQuestion.explanation,
          optionCounts,
        }
      : null;

    return {
      success: true,
      data: {
        session: mapSessionRow(
          sessionRow,
          quizRes.data?.title ?? "Quiz Session",
          questions.length
        ),
        participants,
        leaderboard,
        questions,
        currentQuestionAnsweredCount,
        currentQuestionReveal,
      },
    };
  } catch (err) {
    const rawMsg =
      err instanceof Error
        ? err.message
        : "Failed to load hosted session details.";
    return {
      success: false,
      error: {
        code: "SESSION_SERVICE_ERROR",
        message: rawMsg,
      },
    };
  }
}

/**
 * Starts a game session from `lobby` (or resumes from `paused`).
 * Sets authoritative server start and deadline timestamps.
 */
export async function startGameSession(
  sessionId: string,
  deps: GameSessionServiceDependencies = {}
): Promise<ServiceResult<GameSessionRecord>> {
  const idParsed = sessionIdSchema.safeParse(sessionId);
  if (!idParsed.success) {
    return {
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid game session ID.",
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

  try {
    return await sessionMutex.runExclusive(
      `session-control:${idParsed.data}`,
      async () => {
        const supabase = deps.getSupabaseClient
          ? await deps.getSupabaseClient()
          : await createClient();

        const authResult = await resolveAuthenticatedTeacherId(supabase);
        if (!authResult.success) return authResult;
        const teacherId = authResult.data;

        const { data: sessionRow, error: fetchError } = await supabase
          .from("game_sessions")
          .select("*")
          .eq("id", idParsed.data)
          .maybeSingle();

        if (fetchError || !sessionRow) {
          return {
            success: false,
            error: {
              code: "SESSION_NOT_FOUND",
              message: fetchError?.message ?? "Game session not found.",
            },
          };
        }

        if (
          !verifyTeacherOwnership({
            authenticatedTeacherId: teacherId,
            resourceOwnerTeacherId: sessionRow.host_teacher_id,
          })
        ) {
          return {
            success: false,
            error: {
              code: "FORBIDDEN_OWNERSHIP_MISMATCH",
              message: "Unauthorized: You do not own this game session.",
            },
          };
        }

        if (sessionRow.status === "completed") {
          return {
            success: false,
            error: {
              code: "INVALID_STATE_TRANSITION",
              message: "Completed sessions cannot be restarted.",
            },
          };
        }

        const { data: questionsData } = await supabase
          .from("questions")
          .select("id, order_index, time_limit_seconds")
          .eq("quiz_id", sessionRow.quiz_id)
          .order("order_index", { ascending: true });

        const questionList = questionsData ?? [];
        if (questionList.length === 0) {
          return {
            success: false,
            error: {
              code: "QUIZ_EMPTY",
              message: "Quiz has no questions to start.",
            },
          };
        }

        // Idempotent guard if session is already active (e.g. double-click Start)
        if (
          sessionRow.status === "active" &&
          sessionRow.question_phase === "question_open"
        ) {
          return {
            success: true,
            data: mapSessionRow(
              sessionRow,
              "Active Session",
              questionList.length
            ),
          };
        }

        const nowDate = deps.now ? deps.now() : new Date();
        const nowIso = nowDate.toISOString();

        const currentQ =
          questionList.find(
            (q) => q.order_index === sessionRow.current_question_index
          ) ?? questionList[0];

        const effectiveQuestionSeconds =
          sessionRow.question_time_limit_override_seconds ??
          currentQ?.time_limit_seconds ??
          30;

        const questionDeadlineIso = new Date(
          nowDate.getTime() + effectiveQuestionSeconds * 1000
        ).toISOString();

        const examDeadlineIso =
          sessionRow.exam_deadline_at ??
          new Date(
            nowDate.getTime() +
              (sessionRow.exam_duration_seconds ?? 1800) * 1000
          ).toISOString();

        const { data: updated, error: updateError } = await supabase
          .from("game_sessions")
          .update({
            status: "active",
            question_phase: "question_open",
            started_at: sessionRow.started_at ?? nowIso,
            question_started_at: nowIso,
            question_deadline_at:
              sessionRow.session_type === "live_competition"
                ? questionDeadlineIso
                : null,
            exam_deadline_at:
              sessionRow.session_type === "exam" ? examDeadlineIso : null,
            updated_at: nowIso,
          })
          .eq("id", sessionRow.id)
          .eq("host_teacher_id", teacherId)
          .select("*")
          .single();

        if (updateError || !updated) {
          return {
            success: false,
            error: {
              code: "SESSION_START_FAILED",
              message:
                updateError?.message ?? "Unable to start game session.",
            },
          };
        }

        invalidateSessionSnapshots(sessionRow.id);

        return {
          success: true,
          data: mapSessionRow(updated, "Active Session", questionList.length),
        };
      }
    );
  } catch (err) {
    const rawMsg =
      err instanceof Error ? err.message : "Failed to start game session.";
    return {
      success: false,
      error: {
        code: "SESSION_SERVICE_ERROR",
        message: rawMsg,
      },
    };
  }
}

/**
 * Transitions the current question in a Live Competition session to
 * `question_closed` (revealing answer statistics and the correct answer) or
 * `leaderboard` (showing current rankings).
 */
export async function updateLiveQuestionPhase(
  sessionId: string,
  nextPhase: "question_closed" | "leaderboard",
  deps: GameSessionServiceDependencies = {},
  options: SessionControlConcurrencyOptions = {}
): Promise<ServiceResult<GameSessionRecord>> {
  const idParsed = sessionIdSchema.safeParse(sessionId);
  if (!idParsed.success) {
    return {
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid game session ID.",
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

  try {
    return await sessionMutex.runExclusive(
      `session-control:${idParsed.data}`,
      async () => {
        const supabase = deps.getSupabaseClient
          ? await deps.getSupabaseClient()
          : await createClient();

        const authResult = await resolveAuthenticatedTeacherId(supabase);
        if (!authResult.success) return authResult;
        const teacherId = authResult.data;

        const { data: sessionRow } = await supabase
          .from("game_sessions")
          .select("*")
          .eq("id", idParsed.data)
          .maybeSingle();

        if (!sessionRow) {
          return {
            success: false,
            error: {
              code: "SESSION_NOT_FOUND",
              message: "Game session not found.",
            },
          };
        }

        if (
          !verifyTeacherOwnership({
            authenticatedTeacherId: teacherId,
            resourceOwnerTeacherId: sessionRow.host_teacher_id,
          })
        ) {
          return {
            success: false,
            error: {
              code: "FORBIDDEN_OWNERSHIP_MISMATCH",
              message: "Unauthorized: You do not own this game session.",
            },
          };
        }

        if (
          options.expectedQuestionIndex !== undefined &&
          sessionRow.current_question_index !== options.expectedQuestionIndex
        ) {
          return {
            success: false,
            error: {
              code: "STALE_STATE_CONFLICT",
              message: "Question has already advanced. Please refresh.",
            },
          };
        }

        // Idempotent close: if timer auto-close and manual teacher click raced,
        // return the already-transitioned state cleanly without error.
        if (sessionRow.question_phase === nextPhase) {
          return {
            success: true,
            data: mapSessionRow(sessionRow, "Active Session", 0),
          };
        }

        if (
          options.expectedPhase !== undefined &&
          sessionRow.question_phase !== options.expectedPhase
        ) {
          return {
            success: false,
            error: {
              code: "STALE_STATE_CONFLICT",
              message: "Question phase has already changed. Please refresh.",
            },
          };
        }

        const nowIso = (deps.now ? deps.now() : new Date()).toISOString();
        const { data: updated, error: updateError } = await supabase
          .from("game_sessions")
          .update({
            question_phase: nextPhase,
            updated_at: nowIso,
          })
          .eq("id", sessionRow.id)
          .eq("host_teacher_id", teacherId)
          .eq("current_question_index", sessionRow.current_question_index)
          .select("*")
          .single();

        if (updateError || !updated) {
          return {
            success: false,
            error: {
              code: "PHASE_UPDATE_FAILED",
              message:
                updateError?.message ?? "Unable to update question phase.",
            },
          };
        }

        invalidateSessionSnapshots(sessionRow.id);

        return {
          success: true,
          data: mapSessionRow(updated, "Active Session", 0),
        };
      }
    );
  } catch (err) {
    const rawMsg =
      err instanceof Error ? err.message : "Failed to update question phase.";
    return {
      success: false,
      error: {
        code: "SESSION_SERVICE_ERROR",
        message: rawMsg,
      },
    };
  }
}

/**
 * Advances a Live Competition session to the next question, or completes the
 * session if the current question was the last question in the quiz.
 */
export async function advanceToNextQuestion(
  sessionId: string,
  deps: GameSessionServiceDependencies = {},
  options: SessionControlConcurrencyOptions = {}
): Promise<ServiceResult<GameSessionRecord>> {
  const idParsed = sessionIdSchema.safeParse(sessionId);
  if (!idParsed.success) {
    return {
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid game session ID.",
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

  try {
    return await sessionMutex.runExclusive(
      `session-control:${idParsed.data}`,
      async () => {
        const supabase = deps.getSupabaseClient
          ? await deps.getSupabaseClient()
          : await createClient();

        const authResult = await resolveAuthenticatedTeacherId(supabase);
        if (!authResult.success) return authResult;
        const teacherId = authResult.data;

        const { data: sessionRow } = await supabase
          .from("game_sessions")
          .select("*")
          .eq("id", idParsed.data)
          .maybeSingle();

        if (!sessionRow) {
          return {
            success: false,
            error: {
              code: "SESSION_NOT_FOUND",
              message: "Game session not found.",
            },
          };
        }

        if (
          !verifyTeacherOwnership({
            authenticatedTeacherId: teacherId,
            resourceOwnerTeacherId: sessionRow.host_teacher_id,
          })
        ) {
          return {
            success: false,
            error: {
              code: "FORBIDDEN_OWNERSHIP_MISMATCH",
              message: "Unauthorized: You do not own this game session.",
            },
          };
        }

        if (
          options.expectedQuestionIndex !== undefined &&
          sessionRow.current_question_index !== options.expectedQuestionIndex
        ) {
          return {
            success: false,
            error: {
              code: "STALE_STATE_CONFLICT",
              message:
                "Question has already advanced. Duplicate click ignored.",
            },
          };
        }

        const { data: questionsData } = await supabase
          .from("questions")
          .select("id, order_index, time_limit_seconds")
          .eq("quiz_id", sessionRow.quiz_id)
          .order("order_index", { ascending: true });

        const questionList = questionsData ?? [];
        const nextIndex = sessionRow.current_question_index + 1;
        const nowDate = deps.now ? deps.now() : new Date();
        const nowIso = nowDate.toISOString();

        if (nextIndex >= questionList.length) {
          // No more questions remain -> complete the session
          const { data: completed, error: completeError } = await supabase
            .from("game_sessions")
            .update({
              status: "completed",
              question_phase: "completed",
              ended_at: nowIso,
              updated_at: nowIso,
            })
            .eq("id", sessionRow.id)
            .eq("host_teacher_id", teacherId)
            .eq("current_question_index", sessionRow.current_question_index)
            .select("*")
            .single();

          if (completeError || !completed) {
            return {
              success: false,
              error: {
                code: "SESSION_COMPLETE_FAILED",
                message:
                  completeError?.message ?? "Unable to complete session.",
              },
            };
          }

          invalidateSessionSnapshots(sessionRow.id);

          return {
            success: true,
            data: mapSessionRow(
              completed,
              "Completed Session",
              questionList.length
            ),
          };
        }

        const nextQ =
          questionList.find((q) => q.order_index === nextIndex) ??
          questionList[nextIndex];
        const effectiveQuestionSeconds =
          sessionRow.question_time_limit_override_seconds ??
          nextQ?.time_limit_seconds ??
          30;

        const questionDeadlineIso = new Date(
          nowDate.getTime() + effectiveQuestionSeconds * 1000
        ).toISOString();

        const { data: updated, error: updateError } = await supabase
          .from("game_sessions")
          .update({
            status: "active",
            question_phase: "question_open",
            current_question_index: nextIndex,
            question_started_at: nowIso,
            question_deadline_at: questionDeadlineIso,
            updated_at: nowIso,
          })
          .eq("id", sessionRow.id)
          .eq("host_teacher_id", teacherId)
          .eq("current_question_index", sessionRow.current_question_index)
          .select("*")
          .single();

        if (updateError || !updated) {
          return {
            success: false,
            error: {
              code: "QUESTION_ADVANCE_FAILED",
              message:
                updateError?.message ?? "Unable to advance to next question.",
            },
          };
        }

        invalidateSessionSnapshots(sessionRow.id);

        return {
          success: true,
          data: mapSessionRow(updated, "Active Session", questionList.length),
        };
      }
    );
  } catch (err) {
    const rawMsg =
      err instanceof Error ? err.message : "Failed to advance question.";
    return {
      success: false,
      error: {
        code: "SESSION_SERVICE_ERROR",
        message: rawMsg,
      },
    };
  }
}

/**
 * Pauses or resumes an active game session.
 */
export async function togglePauseGameSession(
  sessionId: string,
  pause: boolean,
  deps: GameSessionServiceDependencies = {}
): Promise<ServiceResult<GameSessionRecord>> {
  const idParsed = sessionIdSchema.safeParse(sessionId);
  if (!idParsed.success) {
    return {
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid game session ID.",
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

  try {
    return await sessionMutex.runExclusive(
      `session-control:${idParsed.data}`,
      async () => {
        const supabase = deps.getSupabaseClient
          ? await deps.getSupabaseClient()
          : await createClient();

        const authResult = await resolveAuthenticatedTeacherId(supabase);
        if (!authResult.success) return authResult;
        const teacherId = authResult.data;

        const { data: sessionRow } = await supabase
          .from("game_sessions")
          .select("*")
          .eq("id", idParsed.data)
          .maybeSingle();

        if (!sessionRow) {
          return {
            success: false,
            error: {
              code: "SESSION_NOT_FOUND",
              message: "Game session not found.",
            },
          };
        }

        if (
          !verifyTeacherOwnership({
            authenticatedTeacherId: teacherId,
            resourceOwnerTeacherId: sessionRow.host_teacher_id,
          })
        ) {
          return {
            success: false,
            error: {
              code: "FORBIDDEN_OWNERSHIP_MISMATCH",
              message: "Unauthorized: You do not own this game session.",
            },
          };
        }

        const nowIso = (deps.now ? deps.now() : new Date()).toISOString();
        const { data: updated, error: updateError } = await supabase
          .from("game_sessions")
          .update({
            status: pause ? "paused" : "active",
            updated_at: nowIso,
          })
          .eq("id", sessionRow.id)
          .eq("host_teacher_id", teacherId)
          .select("*")
          .single();

        if (updateError || !updated) {
          return {
            success: false,
            error: {
              code: "SESSION_PAUSE_FAILED",
              message:
                updateError?.message ?? "Unable to update session state.",
            },
          };
        }

        invalidateSessionSnapshots(sessionRow.id);

        return {
          success: true,
          data: mapSessionRow(updated, "Session", 0),
        };
      }
    );
  } catch (err) {
    const rawMsg =
      err instanceof Error ? err.message : "Failed to pause/resume session.";
    return {
      success: false,
      error: {
        code: "SESSION_SERVICE_ERROR",
        message: rawMsg,
      },
    };
  }
}

/**
 * Ends a game session (`status = 'completed'`, `question_phase = 'completed'`).
 * In Exam Mode, also finalizes any unsubmitted participant exams atomically
 * (using the Phase 8 RPC when available, or a batched parallel fallback).
 */
export async function endGameSession(
  sessionId: string,
  deps: GameSessionServiceDependencies = {}
): Promise<ServiceResult<GameSessionRecord>> {
  const idParsed = sessionIdSchema.safeParse(sessionId);
  if (!idParsed.success) {
    return {
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid game session ID.",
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

  try {
    return await sessionMutex.runExclusive(
      `session-control:${idParsed.data}`,
      async () => {
        const supabase = deps.getSupabaseClient
          ? await deps.getSupabaseClient()
          : await createClient();

        const authResult = await resolveAuthenticatedTeacherId(supabase);
        if (!authResult.success) return authResult;
        const teacherId = authResult.data;

        const { data: sessionRow } = await supabase
          .from("game_sessions")
          .select("*")
          .eq("id", idParsed.data)
          .maybeSingle();

        if (!sessionRow) {
          return {
            success: false,
            error: {
              code: "SESSION_NOT_FOUND",
              message: "Game session not found.",
            },
          };
        }

        if (
          !verifyTeacherOwnership({
            authenticatedTeacherId: teacherId,
            resourceOwnerTeacherId: sessionRow.host_teacher_id,
          })
        ) {
          return {
            success: false,
            error: {
              code: "FORBIDDEN_OWNERSHIP_MISMATCH",
              message: "Unauthorized: You do not own this game session.",
            },
          };
        }

        const nowIso = (deps.now ? deps.now() : new Date()).toISOString();

        // If Exam Mode, finalize unsubmitted participants atomically
        if (sessionRow.session_type === "exam") {
          let finalizedViaRpc = false;
          if (!deps.getSupabaseClient && typeof supabase.rpc === "function") {
            const rpcRes = await supabase.rpc(
              "finalize_exam_session_participants",
              {
                p_session_id: sessionRow.id,
                p_host_teacher_id: teacherId,
              }
            );
            if (!rpcRes.error) {
              finalizedViaRpc = true;
            }
          }

          if (!finalizedViaRpc) {
            // Batched fallback (1 participants query + 1 answers query + parallel updates)
            const [unsubmittedRes, answersRes] = await Promise.all([
              supabase
                .from("game_participants")
                .select("id")
                .eq("session_id", sessionRow.id)
                .eq("has_submitted_exam", false),
              supabase
                .from("answers")
                .select("participant_id, points_awarded, is_correct")
                .eq("session_id", sessionRow.id),
            ]);

            const scoreByParticipant = new Map<
              string,
              { score: number; correct: number }
            >();
            for (const a of answersRes.data ?? []) {
              const prev = scoreByParticipant.get(a.participant_id) ?? {
                score: 0,
                correct: 0,
              };
              prev.score += a.points_awarded ?? 0;
              if (a.is_correct) prev.correct += 1;
              scoreByParticipant.set(a.participant_id, prev);
            }

            await Promise.all(
              (unsubmittedRes.data ?? []).map((p) => {
                const totals = scoreByParticipant.get(p.id) ?? {
                  score: 0,
                  correct: 0,
                };
                return supabase
                  .from("game_participants")
                  .update({
                    score: totals.score,
                    correct_count: totals.correct,
                    has_submitted_exam: true,
                    submitted_exam_at: nowIso,
                  })
                  .eq("id", p.id)
                  .eq("session_id", sessionRow.id)
                  .eq("has_submitted_exam", false);
              })
            );
          }
        }

        const { data: updated, error: updateError } = await supabase
          .from("game_sessions")
          .update({
            status: "completed",
            question_phase: "completed",
            ended_at: nowIso,
            updated_at: nowIso,
          })
          .eq("id", sessionRow.id)
          .eq("host_teacher_id", teacherId)
          .select("*")
          .single();

        if (updateError || !updated) {
          return {
            success: false,
            error: {
              code: "SESSION_END_FAILED",
              message: updateError?.message ?? "Unable to end game session.",
            },
          };
        }

        invalidateSessionSnapshots(sessionRow.id);

        return {
          success: true,
          data: mapSessionRow(updated, "Completed Session", 0),
        };
      }
    );
  } catch (err) {
    const rawMsg =
      err instanceof Error ? err.message : "Failed to end game session.";
    return {
      success: false,
      error: {
        code: "SESSION_SERVICE_ERROR",
        message: rawMsg,
      },
    };
  }
}

/**
 * Removes an inappropriate participant from a teacher-hosted session.
 */
export async function removeParticipantFromSession(
  sessionId: string,
  participantId: string,
  deps: GameSessionServiceDependencies = {}
): Promise<ServiceResult<{ readonly removedParticipantId: string }>> {
  const sParsed = sessionIdSchema.safeParse(sessionId);
  const pParsed = participantIdSchema.safeParse(participantId);

  if (!sParsed.success || !pParsed.success) {
    return {
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid session or participant ID.",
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

  try {
    return await sessionMutex.runExclusive(
      `session-control:${sParsed.data}`,
      async () => {
        const supabase = deps.getSupabaseClient
          ? await deps.getSupabaseClient()
          : await createClient();

        const authResult = await resolveAuthenticatedTeacherId(supabase);
        if (!authResult.success) return authResult;
        const teacherId = authResult.data;

        const { data: sessionRow } = await supabase
          .from("game_sessions")
          .select("id, host_teacher_id")
          .eq("id", sParsed.data)
          .maybeSingle();

        if (!sessionRow) {
          return {
            success: false,
            error: {
              code: "SESSION_NOT_FOUND",
              message: "Game session not found.",
            },
          };
        }

        if (
          !verifyTeacherOwnership({
            authenticatedTeacherId: teacherId,
            resourceOwnerTeacherId: sessionRow.host_teacher_id,
          })
        ) {
          return {
            success: false,
            error: {
              code: "FORBIDDEN_OWNERSHIP_MISMATCH",
              message:
                "Unauthorized: You cannot remove participants from another teacher's session.",
            },
          };
        }

        const { error: deleteError } = await supabase
          .from("game_participants")
          .delete()
          .eq("id", pParsed.data)
          .eq("session_id", sParsed.data);

        if (deleteError) {
          return {
            success: false,
            error: {
              code: "PARTICIPANT_REMOVE_FAILED",
              message: deleteError.message,
            },
          };
        }

        invalidateSessionSnapshots(sParsed.data);

        return {
          success: true,
          data: {
            removedParticipantId: pParsed.data,
          },
        };
      }
    );
  } catch (err) {
    const rawMsg =
      err instanceof Error ? err.message : "Failed to remove participant.";
    return {
      success: false,
      error: {
        code: "SESSION_SERVICE_ERROR",
        message: rawMsg,
      },
    };
  }
}

/**
 * Builds the Projector Screen state snapshot (`/projector/[sessionId]`).
 * Strictly ensures `closedReveal` (correct answer & explanation) is ONLY populated
 * when the question is closed (`question_closed`, `leaderboard`, or `completed`).
 */
async function loadProjectorSnapshotWithClient(
  supabase: SupabaseClient<Database>,
  sessionId: string,
  nowIso: string
): Promise<ServiceResult<ProjectorSessionSnapshot>> {
  // Step 1: Fetch session overview and participants in parallel
  const [overviewRes, participantsRes] = await Promise.all([
    supabase.rpc("get_public_session_overview", { p_session_id: sessionId }),
    supabase
      .from("game_participants")
      .select(
        "id, session_id, nickname, score, streak, correct_count, is_connected, has_submitted_exam, submitted_exam_at, joined_at, last_seen_at"
      )
      .eq("session_id", sessionId)
      .order("score", { ascending: false }),
  ]);

  const overviewError = overviewRes.error;
  throwIfTransientPgError(overviewError);
  throwIfTransientPgError(participantsRes.error);

  const overview = Array.isArray(overviewRes.data)
    ? overviewRes.data[0]
    : null;
  if (overviewError || !overview) {
    return {
      success: false,
      error: normalizeGameSessionDatabaseError(
        overviewError,
        "SESSION_NOT_FOUND",
        "Game session not found."
      ),
    };
  }

  const participants = (participantsRes.data ?? []).map(mapParticipantRow);
  const leaderboard = computeRankedLeaderboard(participants);

  const needsActiveQuestion =
    overview.status === "active" || overview.status === "paused";
  const isQuestionClosed =
    overview.question_phase === "question_closed" ||
    overview.question_phase === "leaderboard" ||
    overview.question_phase === "completed" ||
    overview.status === "completed";

  // Step 2: Fetch active question and (if closed) reveal data in parallel
  const [activeQRes, revealRes] = await Promise.all([
    needsActiveQuestion
      ? supabase.rpc("get_active_session_question", {
          p_session_id: sessionId,
        })
      : Promise.resolve({ data: null, error: null }),
    isQuestionClosed
      ? supabase.rpc("get_closed_question_reveal", { p_session_id: sessionId })
      : Promise.resolve({ data: null, error: null }),
  ]);

  let activeQuestion: SanitizedQuestion | null = null;
  const qRow = Array.isArray(activeQRes.data) ? activeQRes.data[0] : null;
  if (qRow) {
    activeQuestion = {
      question_id: qRow.question_id,
      quiz_id: qRow.quiz_id,
      order_index: qRow.order_index,
      question_type: qRow.question_type,
      question_text: qRow.question_text,
      media_url: qRow.media_url ?? null,
      options: parseOptionsJson(qRow.options),
      time_limit_seconds:
        overview.question_time_limit_override_seconds ??
        qRow.time_limit_seconds,
      points: qRow.points,
    };
  }

  let closedReveal: ClosedQuestionReveal | null = null;
  const rev = Array.isArray(revealRes.data) ? revealRes.data[0] : null;
  if (rev) {
    closedReveal = {
      questionId: rev.question_id,
      orderIndex: rev.order_index,
      correctOptionId: rev.correct_option_id,
      explanation: rev.explanation ?? null,
      optionCounts: parseOptionCountsJson(rev.option_counts),
    };
  }

  return {
    success: true,
    data: {
      session: {
        id: overview.session_id,
        quizId: overview.quiz_id,
        quizTitle: overview.quiz_title,
        totalQuestions: overview.total_questions,
        classroomId: null,
        hostTeacherId: "",
        gamePin: overview.game_pin,
        sessionType: overview.session_type,
        mode: overview.mode,
        status: overview.status,
        questionPhase: overview.question_phase,
        currentQuestionIndex: overview.current_question_index,
        questionTimeLimitOverrideSeconds:
          overview.question_time_limit_override_seconds,
        speedBonusEnabled: overview.speed_bonus_enabled,
        examDurationSeconds: overview.exam_duration_seconds,
        questionStartedAt: overview.question_started_at,
        questionDeadlineAt: overview.question_deadline_at,
        examDeadlineAt: overview.exam_deadline_at,
        allowLateJoin: overview.allow_late_join,
        startedAt: overview.started_at,
        endedAt: overview.ended_at,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      participants,
      leaderboard,
      activeQuestion,
      closedReveal,
      serverNow: nowIso,
    },
  };
}

export async function getProjectorSessionSnapshot(
  sessionId: string,
  deps: GameSessionServiceDependencies = {}
): Promise<ServiceResult<ProjectorSessionSnapshot>> {
  const idParsed = sessionIdSchema.safeParse(sessionId);
  if (!idParsed.success) {
    return {
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid game session ID.",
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

  const nowIso = (deps.now ? deps.now() : new Date()).toISOString();

  // Bypass cache/singleflight when a custom client is injected (keeps unit tests isolated)
  if (deps.getSupabaseClient) {
    try {
      const supabase = await deps.getSupabaseClient();
      return await loadProjectorSnapshotWithClient(
        supabase,
        idParsed.data,
        nowIso
      );
    } catch (err) {
      const rawMsg =
        err instanceof Error
          ? err.message
          : "Failed to load projector session snapshot.";
      return {
        success: false,
        error: {
          code: "SESSION_SERVICE_ERROR",
          message: rawMsg,
        },
      };
    }
  }

  const cacheKey = `projector:${idParsed.data}`;
  const cached = snapshotCache.get(cacheKey);
  if (cached) {
    return cached.value as ServiceResult<ProjectorSessionSnapshot>;
  }

  try {
    return await snapshotSingleflight.do(cacheKey, async () => {
      const result = await withConcurrencyRetry(() =>
        executeWithLoadBalancer("read", (client) =>
          loadProjectorSnapshotWithClient(client, idParsed.data, nowIso)
        )
      );
      if (result.success) {
        snapshotCache.set(cacheKey, result, PROJECTOR_CACHE_TTL_MS);
      }
      return result;
    });
  } catch (err) {
    const rawMsg =
      err instanceof Error
        ? err.message
        : "Failed to load projector session snapshot.";
    return {
      success: false,
      error: {
        code: "SESSION_SERVICE_ERROR",
        message: rawMsg,
      },
    };
  }
}

async function resolveVerifiedStudentCookie(
  targetSessionId: string,
  deps: GameSessionServiceDependencies
): Promise<
  ServiceResult<{
    readonly participantId: string;
    readonly sessionId: string;
    readonly nickname: string;
    readonly tokenHash: string;
  }>
> {
  const cookieStore = deps.getCookieStore
    ? await deps.getCookieStore()
    : ((await cookies()) as unknown as StudentCookieStore);

  const rawCookie = cookieStore.get(STUDENT_SESSION_COOKIE_NAME)?.value;
  if (!rawCookie) {
    return {
      success: false,
      error: {
        code: "STUDENT_UNAUTHORIZED",
        message: "Please join the session with your Game PIN and nickname first.",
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
        message: "Invalid student session cookie. Please rejoin the session.",
      },
    };
  }

  const validated = studentSessionCookieSchema.safeParse(parsedJson);
  if (!validated.success) {
    return {
      success: false,
      error: {
        code: "INVALID_SESSION_COOKIE",
        message: "Student session expired or invalid. Please rejoin.",
      },
    };
  }

  if (validated.data.sessionId !== targetSessionId) {
    return {
      success: false,
      error: {
        code: "FORBIDDEN_IMPERSONATION",
        message:
          "Your active student session belongs to a different game PIN. Please join this session.",
      },
    };
  }

  return {
    success: true,
    data: {
      participantId: validated.data.participantId,
      sessionId: validated.data.sessionId,
      nickname: validated.data.nickname,
      tokenHash: hashStudentSessionToken(validated.data.rawToken),
    },
  };
}

/**
 * Retrieves the authoritative Student Gameplay Snapshot (`/play/[sessionId]`).
 * Enforces:
 * - Valid HTTP-only student session cookie & SHA-256 token hash match.
 * - Never exposes another student's answers.
 * - Never exposes `correct_option_id` or `explanation` while a question is open.
 */
export async function getStudentGameplaySnapshot(
  sessionId: string,
  deps: GameSessionServiceDependencies = {}
): Promise<ServiceResult<StudentGameplaySnapshot>> {
  const idParsed = sessionIdSchema.safeParse(sessionId);
  if (!idParsed.success) {
    return {
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid game session ID.",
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

  const cookieAuth = await resolveVerifiedStudentCookie(idParsed.data, deps);
  if (!cookieAuth.success) {
    return cookieAuth;
  }

  try {
    // Run participant verification and public session snapshot in parallel
    const [verifyRes, projectorResult] = await Promise.all([
      deps.getSupabaseClient
        ? deps.getSupabaseClient().then((supabase) =>
            supabase.rpc("verify_student_participant_token", {
              p_session_id: idParsed.data,
              p_participant_id: cookieAuth.data.participantId,
              p_token_hash: cookieAuth.data.tokenHash,
            })
          )
        : withConcurrencyRetry(() =>
            executeWithLoadBalancer("read", async (client) => {
              const res = await client.rpc("verify_student_participant_token", {
                p_session_id: idParsed.data,
                p_participant_id: cookieAuth.data.participantId,
                p_token_hash: cookieAuth.data.tokenHash,
              });
              throwIfTransientPgError(res.error);
              return res;
            })
          ),
      getProjectorSessionSnapshot(idParsed.data, deps),
    ]);

    const { data: verifiedRows, error: verifyError } = verifyRes;
    const verifiedParticipant = Array.isArray(verifiedRows)
      ? verifiedRows[0]
      : null;

    if (verifyError || !verifiedParticipant) {
      return {
        success: false,
        error: {
          code: "STUDENT_UNAUTHORIZED",
          message:
            verifyError?.message ??
            "Your participant session is no longer active in this game.",
        },
      };
    }

    if (!projectorResult.success) {
      return projectorResult;
    }

    const { session, leaderboard, activeQuestion, closedReveal, serverNow } =
      projectorResult.data;

    let submittedAnswerForCurrentQuestion: StudentGameplaySnapshot["submittedAnswerForCurrentQuestion"] =
      null;

    if (
      session.sessionType === "live_competition" &&
      session.status !== "lobby" &&
      activeQuestion
    ) {
      const { data: currentSubRows } = deps.getSupabaseClient
        ? await (await deps.getSupabaseClient()).rpc(
            "get_student_current_question_submission",
            {
              p_session_id: idParsed.data,
              p_participant_id: cookieAuth.data.participantId,
              p_token_hash: cookieAuth.data.tokenHash,
            }
          )
        : await executeWithLoadBalancer("read", (client) =>
            Promise.resolve(
              client.rpc("get_student_current_question_submission", {
                p_session_id: idParsed.data,
                p_participant_id: cookieAuth.data.participantId,
                p_token_hash: cookieAuth.data.tokenHash,
              })
            )
          );
      const subRow = Array.isArray(currentSubRows) ? currentSubRows[0] : null;
      if (subRow && subRow.selected_option_id) {
        const isClosed =
          session.questionPhase === "question_closed" ||
          session.questionPhase === "leaderboard" ||
          session.questionPhase === "completed" ||
          session.status === "completed";
        submittedAnswerForCurrentQuestion = {
          selectedOptionId: subRow.selected_option_id,
          isCorrect: isClosed ? (subRow.is_correct ?? null) : null,
          pointsAwarded: isClosed ? (subRow.points_awarded ?? null) : null,
        };
      }
    }

    let examQuestions: StudentExamQuestionItem[] = [];
    if (session.sessionType === "exam" && session.status !== "lobby") {
      const { data: examQRows } = deps.getSupabaseClient
        ? await (await deps.getSupabaseClient()).rpc(
            "get_student_exam_questions",
            {
              p_session_id: idParsed.data,
              p_participant_id: cookieAuth.data.participantId,
              p_token_hash: cookieAuth.data.tokenHash,
            }
          )
        : await executeWithLoadBalancer("read", (client) =>
            Promise.resolve(
              client.rpc("get_student_exam_questions", {
                p_session_id: idParsed.data,
                p_participant_id: cookieAuth.data.participantId,
                p_token_hash: cookieAuth.data.tokenHash,
              })
            )
          );

      examQuestions = (examQRows ?? []).map((row) => {
        const sanitized = sanitizeQuestionForStudent({
          id: row.question_id,
          quiz_id: row.quiz_id,
          order_index: row.order_index,
          question_type: row.question_type,
          question_text: row.question_text,
          media_url: row.media_url,
          options: row.options,
          correct_option_id: "",
          explanation: null,
          time_limit_seconds: row.time_limit_seconds,
          points: row.points,
          created_at: serverNow,
          updated_at: serverNow,
        });

        return {
          ...sanitized,
          savedSelectedOptionId: row.saved_selected_option_id ?? null,
        };
      });
    }

    return {
      success: true,
      data: {
        participant: {
          id: verifiedParticipant.participant_id,
          sessionId: verifiedParticipant.session_id,
          nickname: verifiedParticipant.nickname,
          score: verifiedParticipant.score,
          streak: verifiedParticipant.streak,
          correctCount: verifiedParticipant.correct_count,
          isConnected: true,
          hasSubmittedExam: Boolean(verifiedParticipant.has_submitted_exam),
          submittedExamAt: verifiedParticipant.submitted_exam_at ?? null,
          joinedAt: verifiedParticipant.joined_at,
          lastSeenAt: serverNow,
        },
        session,
        leaderboard,
        activeQuestion,
        submittedAnswerForCurrentQuestion,
        closedReveal,
        examQuestions,
        serverNow,
      },
    };
  } catch (err) {
    const rawMsg =
      err instanceof Error
        ? err.message
        : "Failed to load student gameplay state.";
    return {
      success: false,
      error: {
        code: "STUDENT_GAMEPLAY_ERROR",
        message: rawMsg,
      },
    };
  }
}

/**
 * Submits an answer for the active question in Mode A: Live Competition.
 * Enforces:
 * - Student token hash verification.
 * - Single submission per question (duplicate prevention).
 * - Server-side deadline check.
 * - Server-side speed-weighted or flat scoring.
 */
export async function submitLiveCompetitionAnswer(
  input: SubmitLiveAnswerInput,
  deps: GameSessionServiceDependencies = {}
): Promise<ServiceResult<AnswerEvaluationResult>> {
  const parsed = submitLiveAnswerSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message:
          parsed.error.issues[0]?.message ?? "Invalid answer submission.",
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

  const cookieAuth = await resolveVerifiedStudentCookie(
    parsed.data.sessionId,
    deps
  );
  if (!cookieAuth.success) {
    return cookieAuth;
  }

  const answerLockKey = `answer:${parsed.data.sessionId}:${cookieAuth.data.participantId}:${parsed.data.questionId}`;

  try {
    return await sessionMutex.runExclusive(answerLockKey, async () => {
      const { data, error } = await withConcurrencyRetry(async () => {
        if (deps.getSupabaseClient) {
          const supabase = await deps.getSupabaseClient();
          const res = await supabase.rpc("submit_participant_answer", {
            p_session_id: parsed.data.sessionId,
            p_participant_id: cookieAuth.data.participantId,
            p_token_hash: cookieAuth.data.tokenHash,
            p_question_id: parsed.data.questionId,
            p_selected_option_id: parsed.data.selectedOptionId,
            p_response_time_ms: parsed.data.responseTimeMs,
          });
          throwIfTransientPgError(res.error);
          return res;
        }

        return executeWithLoadBalancer("write", async (client) => {
          const res = await client.rpc("submit_participant_answer", {
            p_session_id: parsed.data.sessionId,
            p_participant_id: cookieAuth.data.participantId,
            p_token_hash: cookieAuth.data.tokenHash,
            p_question_id: parsed.data.questionId,
            p_selected_option_id: parsed.data.selectedOptionId,
            p_response_time_ms: parsed.data.responseTimeMs,
          });
          throwIfTransientPgError(res.error);
          return res;
        });
      });

      if (error) {
        const lower = error.message.toLowerCase();
        if (
          error.code === "23505" ||
          lower.includes("uq_answers_session_participant_question") ||
          lower.includes("duplicate")
        ) {
          return {
            success: false,
            error: {
              code: "DUPLICATE_SUBMISSION",
              message: "You have already submitted an answer for this question.",
            },
          };
        }

        if (lower.includes("deadline") || lower.includes("closed")) {
          return {
            success: false,
            error: {
              code: "DEADLINE_EXPIRED",
              message: "Time has expired for this question.",
            },
          };
        }

        return {
          success: false,
          error: {
            code: "ANSWER_SUBMISSION_FAILED",
            message: error.message,
          },
        };
      }

      const row = Array.isArray(data) ? data[0] : null;
      if (!row) {
        return {
          success: false,
          error: {
            code: "ANSWER_SUBMISSION_FAILED",
            message: "Unable to record answer submission.",
          },
        };
      }

      invalidateSessionSnapshots(parsed.data.sessionId);

      const awardedAchievements: string[] = [];
      if (row.new_streak === 3) awardedAchievements.push("streak_3");
      if (row.new_streak === 5) awardedAchievements.push("streak_5");

      return {
        success: true,
        data: {
          isCorrect: row.is_correct,
          pointsAwarded: row.points_awarded,
          newTotalScore: row.new_total_score,
          newStreak: row.new_streak,
          awardedAchievements,
        },
      };
    });
  } catch (err) {
    const rawMsg =
      err instanceof Error ? err.message : "Failed to submit answer.";
    return {
      success: false,
      error: {
        code: "ANSWER_SERVICE_ERROR",
        message: rawMsg,
      },
    };
  }
}

/**
 * Saves or updates a student's selected option for a question in Mode B: Exam Mode
 * prior to final exam submission.
 */
export async function saveStudentExamDraftAnswer(
  input: SaveExamDraftAnswerInput,
  deps: GameSessionServiceDependencies = {}
): Promise<
  ServiceResult<{
    readonly questionId: string;
    readonly selectedOptionId: string;
    readonly savedAt: string;
  }>
> {
  const parsed = saveExamDraftAnswerSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid exam answer.",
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

  const cookieAuth = await resolveVerifiedStudentCookie(
    parsed.data.sessionId,
    deps
  );
  if (!cookieAuth.success) {
    return cookieAuth;
  }

  const draftLockKey = `exam-draft:${parsed.data.sessionId}:${cookieAuth.data.participantId}:${parsed.data.questionId}`;

  try {
    return await sessionMutex.runExclusive(draftLockKey, async () => {
      const { data, error } = await withConcurrencyRetry(async () => {
        if (deps.getSupabaseClient) {
          const supabase = await deps.getSupabaseClient();
          const res = await supabase.rpc("save_exam_draft_answer", {
            p_session_id: parsed.data.sessionId,
            p_participant_id: cookieAuth.data.participantId,
            p_token_hash: cookieAuth.data.tokenHash,
            p_question_id: parsed.data.questionId,
            p_selected_option_id: parsed.data.selectedOptionId,
          });
          throwIfTransientPgError(res.error);
          return res;
        }

        return executeWithLoadBalancer("write", async (client) => {
          const res = await client.rpc("save_exam_draft_answer", {
            p_session_id: parsed.data.sessionId,
            p_participant_id: cookieAuth.data.participantId,
            p_token_hash: cookieAuth.data.tokenHash,
            p_question_id: parsed.data.questionId,
            p_selected_option_id: parsed.data.selectedOptionId,
          });
          throwIfTransientPgError(res.error);
          return res;
        });
      });

      if (error) {
        return {
          success: false,
          error: {
            code: "EXAM_DRAFT_SAVE_FAILED",
            message: error.message,
          },
        };
      }

      const row = Array.isArray(data) ? data[0] : null;
      if (!row) {
        return {
          success: false,
          error: {
            code: "EXAM_DRAFT_SAVE_FAILED",
            message: "Unable to save draft answer.",
          },
        };
      }

      return {
        success: true,
        data: {
          questionId: row.question_id,
          selectedOptionId: row.selected_option_id,
          savedAt: row.saved_at,
        },
      };
    });
  } catch (err) {
    const rawMsg =
      err instanceof Error ? err.message : "Failed to save exam draft answer.";
    return {
      success: false,
      error: {
        code: "EXAM_SERVICE_ERROR",
        message: rawMsg,
      },
    };
  }
}

/**
 * Submits and grades a student's complete Exam Mode session on the server.
 * Prevents duplicate exam submissions and calculates the final score from
 * configured question points.
 */
export async function submitStudentExam(
  input: SubmitExamSessionInput,
  deps: GameSessionServiceDependencies = {}
): Promise<ServiceResult<ExamSubmissionResult>> {
  const parsed = submitExamSessionSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message:
          parsed.error.issues[0]?.message ?? "Invalid exam submission payload.",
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

  const cookieAuth = await resolveVerifiedStudentCookie(
    parsed.data.sessionId,
    deps
  );
  if (!cookieAuth.success) {
    return cookieAuth;
  }

  const submitLockKey = `exam-submit:${parsed.data.sessionId}:${cookieAuth.data.participantId}`;

  try {
    return await sessionMutex.runExclusive(submitLockKey, async () => {
      const { data, error } = await withConcurrencyRetry(async () => {
        if (deps.getSupabaseClient) {
          const supabase = await deps.getSupabaseClient();
          const res = await supabase.rpc("submit_exam_session", {
            p_session_id: parsed.data.sessionId,
            p_participant_id: cookieAuth.data.participantId,
            p_token_hash: cookieAuth.data.tokenHash,
            p_answers: parsed.data.answers,
          });
          throwIfTransientPgError(res.error);
          return res;
        }

        return executeWithLoadBalancer("write", async (client) => {
          const res = await client.rpc("submit_exam_session", {
            p_session_id: parsed.data.sessionId,
            p_participant_id: cookieAuth.data.participantId,
            p_token_hash: cookieAuth.data.tokenHash,
            p_answers: parsed.data.answers,
          });
          throwIfTransientPgError(res.error);
          return res;
        });
      });

      if (error) {
        const lower = error.message.toLowerCase();
        if (lower.includes("already been submitted")) {
          return {
            success: false,
            error: {
              code: "EXAM_ALREADY_SUBMITTED",
              message: "Your exam has already been submitted and graded.",
            },
          };
        }

        return {
          success: false,
          error: {
            code: "EXAM_SUBMISSION_FAILED",
            message: error.message,
          },
        };
      }

      const row = Array.isArray(data) ? data[0] : null;
      if (!row) {
        return {
          success: false,
          error: {
            code: "EXAM_SUBMISSION_FAILED",
            message: "Unable to finalize exam submission.",
          },
        };
      }

      invalidateSessionSnapshots(parsed.data.sessionId);

      return {
        success: true,
        data: {
          participantId: row.participant_id,
          totalScore: row.total_score,
          maxPossibleScore: row.max_possible_score,
          correctCount: row.correct_count,
          totalQuestions: row.total_questions,
          submittedAt: row.submitted_at,
        },
      };
    });
  } catch (err) {
    const rawMsg =
      err instanceof Error ? err.message : "Failed to submit exam.";
    return {
      success: false,
      error: {
        code: "EXAM_SERVICE_ERROR",
        message: rawMsg,
      },
    };
  }
}

