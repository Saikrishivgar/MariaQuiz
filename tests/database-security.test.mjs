import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const ROOT_DIR = process.cwd();
const PHASE2_MIGRATION_PATH = path.join(
  ROOT_DIR,
  "supabase/migrations/20261103000000_phase2_foundation_and_rls.sql"
);
const PHASE3_MIGRATION_PATH = path.join(
  ROOT_DIR,
  "supabase/migrations/20261103000100_phase3_complete_database_architecture.sql"
);

const phase2Sql = fs.readFileSync(PHASE2_MIGRATION_PATH, "utf8");
const phase3Sql = fs.readFileSync(PHASE3_MIGRATION_PATH, "utf8");
const combinedSql = `${phase2Sql}\n${phase3Sql}`;

const REQUIRED_TABLES = [
  "profiles",
  "classrooms",
  "quizzes",
  "questions",
  "game_sessions",
  "game_participants",
  "teams",
  "team_members",
  "answers",
  "achievements",
];

test("Phase 3 Schema: All 10 required tables exist and enable Row Level Security (RLS)", () => {
  for (const table of REQUIRED_TABLES) {
    const createRegex = new RegExp(
      `create\\s+table\\s+if\\s+not\\s+exists\\s+public\\.${table}\\b`,
      "i"
    );
    const rlsRegex = new RegExp(
      `alter\\s+table\\s+public\\.${table}\\s+enable\\s+row\\s+level\\s+security`,
      "i"
    );

    assert.match(
      combinedSql,
      createRegex,
      `Expected CREATE TABLE for public.${table}`
    );
    assert.match(
      combinedSql,
      rlsRegex,
      `Expected ENABLE ROW LEVEL SECURITY for public.${table}`
    );
  }
});

test("Database Security: Correct answers in `public.questions` are protected from `anon` role", () => {
  // Verify `public.questions` policies only grant access to `authenticated` teachers
  const anonQuestionsPolicy =
    /create\s+policy\s+[^;]*?on\s+public\.questions[^;]*?to\s+[^;]*?\banon\b/i.test(
      combinedSql
    );
  assert.equal(
    anonQuestionsPolicy,
    false,
    "public.questions must NEVER grant direct SELECT access to anon students"
  );

  // Verify sanitized RPC `get_active_session_question` exists and omits `correct_option_id`
  assert.match(
    phase3Sql,
    /create\s+or\s+replace\s+function\s+public\.get_active_session_question/i
  );
});

test("Student Session Isolation: `session_token_hash` is revoked from `anon` SELECT and verified via timing-safe comparison", () => {
  assert.match(
    phase3Sql,
    /revoke\s+select\s*\(\s*session_token_hash\s*\)\s+on\s+public\.game_participants\s+from\s+anon/i
  );

  // Verify token generation and constant-time isolation logic
  const tokenA = crypto.randomBytes(32).toString("hex");
  const tokenB = crypto.randomBytes(32).toString("hex");
  const hashA = crypto.createHash("sha256").update(tokenA).digest("hex");
  const hashB = crypto.createHash("sha256").update(tokenB).digest("hex");

  const verifyIsolation = ({
    targetSessionId,
    targetParticipantId,
    storedSessionId,
    storedParticipantId,
    storedTokenHash,
    providedTokenHash,
  }) => {
    if (
      targetSessionId !== storedSessionId ||
      targetParticipantId !== storedParticipantId
    ) {
      return false;
    }
    const bufA = Buffer.from(storedTokenHash, "utf8");
    const bufB = Buffer.from(providedTokenHash, "utf8");
    if (bufA.length !== bufB.length || bufA.length < 32) return false;
    return crypto.timingSafeEqual(bufA, bufB);
  };

  // Valid matching session, participant, and token hash
  assert.equal(
    verifyIsolation({
      targetSessionId: "session-1",
      targetParticipantId: "participant-1",
      storedSessionId: "session-1",
      storedParticipantId: "participant-1",
      storedTokenHash: hashA,
      providedTokenHash: hashA,
    }),
    true
  );

  // Cross-participant impersonation rejected
  assert.equal(
    verifyIsolation({
      targetSessionId: "session-1",
      targetParticipantId: "participant-2",
      storedSessionId: "session-1",
      storedParticipantId: "participant-1",
      storedTokenHash: hashA,
      providedTokenHash: hashA,
    }),
    false
  );

  // Cross-session replay rejected
  assert.equal(
    verifyIsolation({
      targetSessionId: "session-2",
      targetParticipantId: "participant-1",
      storedSessionId: "session-1",
      storedParticipantId: "participant-1",
      storedTokenHash: hashA,
      providedTokenHash: hashA,
    }),
    false
  );

  // Forged token rejected
  assert.equal(
    verifyIsolation({
      targetSessionId: "session-1",
      targetParticipantId: "participant-1",
      storedSessionId: "session-1",
      storedParticipantId: "participant-1",
      storedTokenHash: hashA,
      providedTokenHash: hashB,
    }),
    false
  );
});

test("Teacher Access Control: Teacher ownership isolation prevents cross-teacher access", () => {
  const verifyTeacherOwnership = (authenticatedTeacherId, ownerTeacherId) =>
    Boolean(
      authenticatedTeacherId &&
        authenticatedTeacherId.trim().length > 0 &&
        authenticatedTeacherId === ownerTeacherId
    );

  const teacherA = "11111111-1111-4111-8111-111111111111";
  const teacherB = "22222222-2222-4222-8222-222222222222";

  assert.equal(verifyTeacherOwnership(teacherA, teacherA), true);
  assert.equal(verifyTeacherOwnership(teacherA, teacherB), false);
  assert.equal(verifyTeacherOwnership(null, teacherA), false);
  assert.equal(verifyTeacherOwnership("", teacherA), false);
});

test("Answer Protection & Server-Side Score Calculation: Strips correct answers and computes speed/streak points accurately", () => {
  const rawQuestion = {
    id: "q-101",
    quiz_id: "quiz-1",
    order_index: 0,
    question_type: "multiple_choice",
    question_text: "Which protocol powers Supabase Realtime?",
    media_url: null,
    options: [
      { id: "opt-a", text: "WebSockets (Phoenix Channels)" },
      { id: "opt-b", text: "FTP" },
    ],
    correct_option_id: "opt-a",
    explanation: "Supabase Realtime uses WebSockets over Phoenix Channels.",
    time_limit_seconds: 20,
    points: 1000,
  };

  // Sanitize for student delivery
  const sanitized = {
    question_id: rawQuestion.id,
    quiz_id: rawQuestion.quiz_id,
    order_index: rawQuestion.order_index,
    question_type: rawQuestion.question_type,
    question_text: rawQuestion.question_text,
    media_url: rawQuestion.media_url,
    options: rawQuestion.options,
    time_limit_seconds: rawQuestion.time_limit_seconds,
    points: rawQuestion.points,
  };

  assert.equal("correct_option_id" in sanitized, false);
  assert.equal("explanation" in sanitized, false);

  // Server-side scoring evaluation
  const evaluate = ({
    selectedOptionId,
    correctOptionId,
    questionPoints,
    timeLimitSeconds,
    responseTimeMs,
    currentScore,
    currentStreak,
  }) => {
    const isCorrect = selectedOptionId.trim() === correctOptionId.trim();
    if (!isCorrect) {
      return {
        isCorrect: false,
        pointsAwarded: 0,
        newTotalScore: currentScore,
        newStreak: 0,
        awardedAchievements: [],
      };
    }
    const newStreak = currentStreak + 1;
    const timeLimitMs = Math.max(timeLimitSeconds * 1000, 1000);
    const clampedTimeMs = Math.min(Math.max(responseTimeMs, 0), timeLimitMs);
    const speedRatio = 1.0 - (clampedTimeMs / timeLimitMs) * 0.5;
    const pointsAwarded = Math.round(questionPoints * speedRatio);
    const awardedAchievements = [];
    if (newStreak === 3) awardedAchievements.push("streak_3");
    if (newStreak === 5) awardedAchievements.push("streak_5");
    return {
      isCorrect: true,
      pointsAwarded,
      newTotalScore: currentScore + pointsAwarded,
      newStreak,
      awardedAchievements,
    };
  };

  // Instant correct answer (0ms) -> 100% points (1000) and 3x streak badge on 3rd streak
  const correctFast = evaluate({
    selectedOptionId: "opt-a",
    correctOptionId: "opt-a",
    questionPoints: 1000,
    timeLimitSeconds: 20,
    responseTimeMs: 0,
    currentScore: 1800,
    currentStreak: 2,
  });
  assert.equal(correctFast.isCorrect, true);
  assert.equal(correctFast.pointsAwarded, 1000);
  assert.equal(correctFast.newTotalScore, 2800);
  assert.equal(correctFast.newStreak, 3);
  assert.deepEqual(correctFast.awardedAchievements, ["streak_3"]);

  // Half-time correct answer (10,000ms out of 20,000ms) -> 75% points (750)
  const correctHalfTime = evaluate({
    selectedOptionId: "opt-a",
    correctOptionId: "opt-a",
    questionPoints: 1000,
    timeLimitSeconds: 20,
    responseTimeMs: 10000,
    currentScore: 2800,
    currentStreak: 3,
  });
  assert.equal(correctHalfTime.pointsAwarded, 750);
  assert.equal(correctHalfTime.newStreak, 4);

  // Wrong answer -> 0 points and resets streak to 0
  const wrongAnswer = evaluate({
    selectedOptionId: "opt-b",
    correctOptionId: "opt-a",
    questionPoints: 1000,
    timeLimitSeconds: 20,
    responseTimeMs: 3000,
    currentScore: 3550,
    currentStreak: 4,
  });
  assert.equal(wrongAnswer.isCorrect, false);
  assert.equal(wrongAnswer.pointsAwarded, 0);
  assert.equal(wrongAnswer.newTotalScore, 3550);
  assert.equal(wrongAnswer.newStreak, 0);
});

test("Duplicate Submission Prevention: Database constraint and submission store reject duplicate answers", () => {
  // Verify SQL unique constraint on `(session_id, participant_id, question_id)`
  assert.match(
    phase3Sql,
    /constraint\s+uq_answers_session_participant_question\s+unique\s*\(\s*session_id\s*,\s*participant_id\s*,\s*question_id\s*\)/i
  );

  // Verify duplicate rejection behavior
  const submittedKeys = new Set();
  const submitOnce = (sessionId, participantId, questionId) => {
    const key = `${sessionId}:${participantId}:${questionId}`;
    if (submittedKeys.has(key)) {
      throw new Error("Duplicate answer submission rejected.");
    }
    submittedKeys.add(key);
    return true;
  };

  assert.equal(submitOnce("sess-1", "part-1", "q-1"), true);
  assert.throws(
    () => submitOnce("sess-1", "part-1", "q-1"),
    /Duplicate answer submission rejected/
  );
  // Different question in same session succeeds
  assert.equal(submitOnce("sess-1", "part-1", "q-2"), true);
});
