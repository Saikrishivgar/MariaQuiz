import crypto from "node:crypto";

import type {
  AnswerEvaluationResult,
  Database,
  QuestionOption,
  SanitizedQuestion,
} from "@/types";

if (typeof window !== "undefined") {
  throw new Error(
    "Security Violation: lib/supabase/game-security.ts is a server-only security module."
  );
}

type QuestionRow = Database["public"]["Tables"]["questions"]["Row"];

/**
 * Strips `correct_option_id` and `explanation` from a database question row
 * before it is broadcast or returned to student clients.
 */
export function sanitizeQuestionForStudent(
  question: QuestionRow
): SanitizedQuestion {
  const rawOptions = Array.isArray(question.options) ? question.options : [];
  const options: QuestionOption[] = [];

  for (const item of rawOptions) {
    if (
      item &&
      typeof item === "object" &&
      "id" in item &&
      "text" in item &&
      typeof item.id === "string" &&
      typeof item.text === "string"
    ) {
      options.push({
        id: item.id,
        text: item.text,
      });
    }
  }

  return {
    question_id: question.id,
    quiz_id: question.quiz_id,
    order_index: question.order_index,
    question_type: question.question_type,
    question_text: question.question_text,
    media_url: question.media_url,
    options,
    time_limit_seconds: question.time_limit_seconds,
    points: question.points,
  };
}

/**
 * Pure server-side answer evaluation and speed-weighted score calculator.
 * Matches the PostgreSQL `submit_participant_answer` RPC calculation rules.
 */
export function evaluateStudentAnswer(params: {
  readonly selectedOptionId: string;
  readonly correctOptionId: string;
  readonly questionPoints: number;
  readonly timeLimitSeconds: number;
  readonly responseTimeMs: number;
  readonly currentScore: number;
  readonly currentStreak: number;
}): AnswerEvaluationResult {
  const isCorrect =
    params.selectedOptionId.trim() === params.correctOptionId.trim();

  if (!isCorrect) {
    return {
      isCorrect: false,
      pointsAwarded: 0,
      newTotalScore: params.currentScore,
      newStreak: 0,
      awardedAchievements: [],
    };
  }

  const newStreak = params.currentStreak + 1;
  const timeLimitMs = Math.max(params.timeLimitSeconds * 1000, 1000);
  const clampedTimeMs = Math.min(
    Math.max(params.responseTimeMs, 0),
    timeLimitMs
  );
  const speedRatio = 1.0 - (clampedTimeMs / timeLimitMs) * 0.5;
  const pointsAwarded = Math.round(params.questionPoints * speedRatio);
  const newTotalScore = params.currentScore + pointsAwarded;

  const awardedAchievements: string[] = [];
  if (newStreak === 3) {
    awardedAchievements.push("streak_3");
  } else if (newStreak === 5) {
    awardedAchievements.push("streak_5");
  }

  return {
    isCorrect: true,
    pointsAwarded,
    newTotalScore,
    newStreak,
    awardedAchievements,
  };
}

/**
 * Verifies that a student participant session is isolated to the target game session
 * and matches the stored SHA-256 session token hash using constant-time comparison.
 */
export function verifyStudentSessionIsolation(params: {
  readonly targetSessionId: string;
  readonly targetParticipantId: string;
  readonly storedSessionId: string;
  readonly storedParticipantId: string;
  readonly storedTokenHash: string;
  readonly providedTokenHash: string;
}): boolean {
  if (
    params.targetSessionId !== params.storedSessionId ||
    params.targetParticipantId !== params.storedParticipantId
  ) {
    return false;
  }

  const storedBuf = Buffer.from(params.storedTokenHash, "utf8");
  const providedBuf = Buffer.from(params.providedTokenHash, "utf8");

  if (storedBuf.length !== providedBuf.length || storedBuf.length < 32) {
    return false;
  }

  return crypto.timingSafeEqual(storedBuf, providedBuf);
}

/**
 * Verifies that a teacher owns the target resource (`classroom`, `quiz`, or `game_session`).
 */
export function verifyTeacherOwnership(params: {
  readonly authenticatedTeacherId: string | null | undefined;
  readonly resourceOwnerTeacherId: string;
}): boolean {
  if (
    !params.authenticatedTeacherId ||
    params.authenticatedTeacherId.trim().length === 0
  ) {
    return false;
  }

  return params.authenticatedTeacherId === params.resourceOwnerTeacherId;
}

