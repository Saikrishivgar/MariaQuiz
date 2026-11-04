import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  advanceToNextQuestion,
  computeRankedLeaderboard,
  createGameSession,
  endGameSession,
  generateSixDigitPin,
  getProjectorSessionSnapshot,
  getStudentGameplaySnapshot,
  getTeacherHostedSessionDetail,
  removeParticipantFromSession,
  saveStudentExamDraftAnswer,
  startGameSession,
  submitLiveCompetitionAnswer,
  submitStudentExam,
  togglePauseGameSession,
  updateLiveQuestionPhase,
} from "@/lib/services/game-session.service";
import {
  registerStudentParticipantSession,
  validateProtectedStudentOperation,
} from "@/lib/services/student-session.service";
import { computeRemainingSeconds } from "@/lib/supabase/realtime";

const TEACHER_1 = "11111111-1111-4111-8111-111111111111";
const TEACHER_2 = "22222222-2222-4222-8222-222222222222";
const QUIZ_PUBLISHED = "33333333-3333-4333-8333-333333333333";
const QUIZ_DRAFT = "44444444-4444-4444-8444-444444444444";
const Q1_ID = "55555555-5555-4555-8555-555555555551";
const Q2_ID = "55555555-5555-4555-8555-555555555552";
const OPT_Q1_A = "opt-q1-a";
const OPT_Q1_B_CORRECT = "opt-q1-b";
const OPT_Q2_A_CORRECT = "opt-q2-a";
const OPT_Q2_B = "opt-q2-b";

function createInMemoryGameplayWorld(initialUserId = TEACHER_1) {
  let activeUserId = initialUserId;
  let uuidCounter = 100;
  const nextUuid = () => {
    uuidCounter += 1;
    const suffix = String(uuidCounter).padStart(12, "0");
    return `99999999-9999-4999-8999-${suffix}`;
  };

  const quizzes = [
    {
      id: QUIZ_PUBLISHED,
      teacher_id: TEACHER_1,
      classroom_id: null,
      title: "Algorithms & Data Structures Live Quiz",
      description: "Published CS Quiz",
      category: "Computer Science",
      is_published: true,
      default_time_limit_seconds: 20,
      default_points: 1000,
      shuffle_questions: false,
      shuffle_options: false,
      created_at: "2026-11-01T10:00:00.000Z",
      updated_at: "2026-11-01T10:00:00.000Z",
    },
    {
      id: QUIZ_DRAFT,
      teacher_id: TEACHER_1,
      classroom_id: null,
      title: "Draft Quiz",
      description: null,
      category: null,
      is_published: false,
      default_time_limit_seconds: 20,
      default_points: 1000,
      shuffle_questions: false,
      shuffle_options: false,
      created_at: "2026-11-01T10:00:00.000Z",
      updated_at: "2026-11-01T10:00:00.000Z",
    },
  ];

  const questions = [
    {
      id: Q1_ID,
      quiz_id: QUIZ_PUBLISHED,
      question_text: "What is the time complexity of binary search?",
      question_type: "multiple_choice",
      order_index: 0,
      options: [
        { id: OPT_Q1_A, text: "O(n)" },
        { id: OPT_Q1_B_CORRECT, text: "O(log n)" },
      ],
      correct_option_id: OPT_Q1_B_CORRECT,
      time_limit_seconds: 20,
      points: 1000,
      explanation: "Binary search halves the search space on each step.",
      media_url: null,
      created_at: "2026-11-01T10:00:00.000Z",
      updated_at: "2026-11-01T10:00:00.000Z",
    },
    {
      id: Q2_ID,
      quiz_id: QUIZ_PUBLISHED,
      question_text: "Which data structure follows FIFO?",
      question_type: "multiple_choice",
      order_index: 1,
      options: [
        { id: OPT_Q2_A_CORRECT, text: "Queue" },
        { id: OPT_Q2_B, text: "Stack" },
      ],
      correct_option_id: OPT_Q2_A_CORRECT,
      time_limit_seconds: 20,
      points: 1000,
      explanation: "A Queue follows First-In, First-Out.",
      media_url: null,
      created_at: "2026-11-01T10:00:00.000Z",
      updated_at: "2026-11-01T10:00:00.000Z",
    },
  ];

  const gameSessions = [];
  const gameParticipants = [];
  const answers = [];
  const cookiesMap = new Map();

  const cookieStore = {
    get(name) {
      const val = cookiesMap.get(name);
      return val ? { value: val } : undefined;
    },
    set(name, value) {
      cookiesMap.set(name, value);
    },
    delete(name) {
      cookiesMap.delete(name);
    },
  };

  function getTableArray(table) {
    if (table === "quizzes") return quizzes;
    if (table === "questions") return questions;
    if (table === "game_sessions") return gameSessions;
    if (table === "game_participants") return gameParticipants;
    if (table === "answers") return answers;
    if (table === "classrooms") return [];
    throw new Error(`Unknown table: ${table}`);
  }

  function createQueryBuilder(table) {
    const state = {
      op: "select",
      filters: [],
      insertPayload: null,
      updatePayload: null,
    };

    const applyFilters = (rows) =>
      rows.filter((row) => state.filters.every((fn) => fn(row)));

    const execute = () => {
      const arr = getTableArray(table);
      if (state.op === "select") {
        return { data: applyFilters(arr), error: null };
      }
      if (state.op === "insert") {
        const items = Array.isArray(state.insertPayload)
          ? state.insertPayload
          : [state.insertPayload];
        const inserted = items.map((item) => {
          const now = new Date().toISOString();
          const row = {
            id: item.id ?? nextUuid(),
            created_at: now,
            updated_at: now,
            ...item,
          };
          if (table === "game_sessions") {
            row.status = row.status ?? "lobby";
            row.session_type = row.session_type ?? "live_competition";
            row.mode = row.mode ?? "individual";
            row.question_phase = row.question_phase ?? "waiting";
            row.current_question_index = row.current_question_index ?? 0;
            row.question_started_at = row.question_started_at ?? null;
            row.question_deadline_at = row.question_deadline_at ?? null;
            row.exam_deadline_at = row.exam_deadline_at ?? null;
            row.started_at = row.started_at ?? null;
            row.ended_at = row.ended_at ?? null;
          }
          arr.push(row);
          return row;
        });
        return { data: inserted, error: null };
      }
      if (state.op === "update") {
        const matched = applyFilters(arr);
        for (const row of matched) {
          Object.assign(row, state.updatePayload);
        }
        return { data: matched, error: null };
      }
      if (state.op === "delete") {
        const matched = applyFilters(arr);
        for (const m of matched) {
          const idx = arr.indexOf(m);
          if (idx !== -1) arr.splice(idx, 1);
        }
        return { data: matched, error: null };
      }
      return { data: [], error: null };
    };

    const builder = {
      select() {
        return builder;
      },
      insert(payload) {
        state.op = "insert";
        state.insertPayload = payload;
        return builder;
      },
      update(payload) {
        state.op = "update";
        state.updatePayload = payload;
        return builder;
      },
      delete() {
        state.op = "delete";
        return builder;
      },
      eq(col, val) {
        state.filters.push((row) => row[col] === val);
        return builder;
      },
      in(col, vals) {
        state.filters.push((row) => vals.includes(row[col]));
        return builder;
      },
      order() {
        return builder;
      },
      limit() {
        return builder;
      },
      maybeSingle() {
        const res = execute();
        return Promise.resolve({
          data: res.data[0] ?? null,
          error: res.error,
        });
      },
      single() {
        const res = execute();
        if (!res.data[0]) {
          return Promise.resolve({
            data: null,
            error: { message: "Row not found", code: "PGRST116" },
          });
        }
        return Promise.resolve({ data: res.data[0], error: null });
      },
      then(onFulfilled, onRejected) {
        return Promise.resolve(execute()).then(onFulfilled, onRejected);
      },
    };

    return builder;
  }

  const supabase = {
    auth: {
      async getUser() {
        if (!activeUserId) {
          return { data: { user: null }, error: { message: "Not logged in" } };
        }
        return {
          data: {
            user: {
              id: activeUserId,
              email: "teacher@mariaquiz.edu",
              user_metadata: { role: "teacher" },
            },
          },
          error: null,
        };
      },
    },
    from(table) {
      return createQueryBuilder(table);
    },
    async rpc(fnName, args) {
      if (fnName === "register_student_participant") {
        const cleanPin = String(args.p_game_pin ?? "").trim();
        const cleanNick = String(args.p_nickname ?? "").trim();
        const session = gameSessions.find(
          (s) =>
            s.game_pin === cleanPin &&
            (s.status === "lobby" || (s.status === "active" && s.allow_late_join))
        );
        if (!session) {
          return {
            data: null,
            error: {
              message: "No active game session found for the provided PIN",
              code: "P0002",
            },
          };
        }
        const dup = gameParticipants.find(
          (p) =>
            p.session_id === session.id &&
            p.nickname.toLowerCase() === cleanNick.toLowerCase()
        );
        if (dup) {
          return {
            data: null,
            error: {
              message: "Nickname is already taken in this game session",
              code: "23505",
            },
          };
        }
        const now = new Date().toISOString();
        const participant = {
          id: nextUuid(),
          session_id: session.id,
          nickname: cleanNick,
          session_token_hash: args.p_token_hash,
          score: 0,
          streak: 0,
          correct_count: 0,
          is_connected: true,
          has_submitted_exam: false,
          submitted_exam_at: null,
          joined_at: now,
          last_seen_at: now,
        };
        gameParticipants.push(participant);
        return {
          data: [
            {
              participant_id: participant.id,
              session_id: session.id,
              game_pin: session.game_pin,
              nickname: participant.nickname,
              joined_at: participant.joined_at,
            },
          ],
          error: null,
        };
      }

      if (fnName === "verify_student_participant_token") {
        const participant = gameParticipants.find(
          (p) =>
            p.id === args.p_participant_id &&
            p.session_id === args.p_session_id &&
            p.session_token_hash === args.p_token_hash
        );
        if (!participant) {
          return { data: [], error: null };
        }
        return {
          data: [
            {
              participant_id: participant.id,
              session_id: participant.session_id,
              nickname: participant.nickname,
              score: participant.score,
              streak: participant.streak,
              correct_count: participant.correct_count,
              has_submitted_exam: participant.has_submitted_exam,
              submitted_exam_at: participant.submitted_exam_at,
              joined_at: participant.joined_at,
            },
          ],
          error: null,
        };
      }

      if (fnName === "submit_participant_answer") {
        const session = gameSessions.find((s) => s.id === args.p_session_id);
        if (!session || session.status !== "active") {
          return {
            data: null,
            error: { message: "Game session is not currently active" },
          };
        }
        if (session.session_type !== "live_competition") {
          return {
            data: null,
            error: {
              message:
                "Live answer submission is only allowed in Live Competition sessions.",
            },
          };
        }
        if (session.question_phase !== "question_open") {
          return {
            data: null,
            error: { message: "Question is closed for submissions" },
          };
        }
        if (
          session.session_type === "live_competition" &&
          session.question_deadline_at &&
          Date.now() > Date.parse(session.question_deadline_at) + 1500
        ) {
          return {
            data: null,
            error: { message: "Submission deadline has expired for this question" },
          };
        }
        const participant = gameParticipants.find(
          (p) =>
            p.id === args.p_participant_id &&
            p.session_id === args.p_session_id &&
            p.session_token_hash === args.p_token_hash
        );
        if (!participant) {
          return {
            data: null,
            error: {
              message:
                "Unauthorized participant session or invalid participant token",
            },
          };
        }
        const existingAnswer = answers.find(
          (a) =>
            a.session_id === session.id &&
            a.participant_id === participant.id &&
            a.question_id === args.p_question_id
        );
        if (existingAnswer) {
          return {
            data: null,
            error: {
              message:
                "duplicate key value violates uq_answers_session_participant_question",
              code: "23505",
            },
          };
        }

        const question = questions.find((q) => q.id === args.p_question_id);
        const optionExists = question?.options.some(
          (o) => o.id === args.p_selected_option_id
        );
        if (!question || !optionExists) {
          return {
            data: null,
            error: { message: "Question or option not found" },
          };
        }

        const isCorrect = question.correct_option_id === args.p_selected_option_id;
        const effectiveTimeLimit =
          session.question_time_limit_override_seconds ??
          question.time_limit_seconds;
        const timeLimitMs = Math.max(effectiveTimeLimit * 1000, 1000);
        const clampedMs = Math.min(
          Math.max(args.p_response_time_ms, 0),
          timeLimitMs
        );

        let pointsAwarded = 0;
        if (isCorrect) {
          if (
            session.session_type === "live_competition" &&
            session.speed_bonus_enabled
          ) {
            const speedBonus = Math.round(
              question.points * 0.5 * (1 - clampedMs / timeLimitMs)
            );
            pointsAwarded = question.points + Math.max(speedBonus, 0);
          } else {
            pointsAwarded = question.points;
          }
        }

        answers.push({
          id: nextUuid(),
          session_id: session.id,
          participant_id: participant.id,
          question_id: question.id,
          selected_option_id: args.p_selected_option_id,
          is_correct: isCorrect,
          response_time_ms: clampedMs,
          points_awarded: pointsAwarded,
          submitted_at: new Date().toISOString(),
        });

        participant.score += pointsAwarded;
        if (isCorrect) {
          participant.correct_count += 1;
          participant.streak += 1;
        } else {
          participant.streak = 0;
        }

        return {
          data: [
            {
              is_correct: isCorrect,
              points_awarded: pointsAwarded,
              new_total_score: participant.score,
              new_streak: participant.streak,
            },
          ],
          error: null,
        };
      }

      if (fnName === "save_exam_draft_answer") {
        const session = gameSessions.find((s) => s.id === args.p_session_id);
        if (!session || session.session_type !== "exam") {
          return { data: null, error: { message: "Not an exam session" } };
        }
        const participant = gameParticipants.find(
          (p) =>
            p.id === args.p_participant_id &&
            p.session_id === args.p_session_id &&
            p.session_token_hash === args.p_token_hash
        );
        if (!participant) {
          return { data: null, error: { message: "Unauthorized participant" } };
        }
        if (participant.has_submitted_exam) {
          return {
            data: null,
            error: { message: "Exam has already been submitted" },
          };
        }

        const q = questions.find((item) => item.id === args.p_question_id);
        const isCorrect = Boolean(
          q && q.correct_option_id === args.p_selected_option_id
        );
        const pts = isCorrect && q ? q.points : 0;

        const existing = answers.find(
          (a) =>
            a.session_id === session.id &&
            a.participant_id === participant.id &&
            a.question_id === args.p_question_id
        );
        const now = new Date().toISOString();
        if (existing) {
          existing.selected_option_id = args.p_selected_option_id;
          existing.is_correct = isCorrect;
          existing.points_awarded = pts;
          existing.submitted_at = now;
        } else {
          answers.push({
            id: nextUuid(),
            session_id: session.id,
            participant_id: participant.id,
            question_id: args.p_question_id,
            selected_option_id: args.p_selected_option_id,
            is_correct: isCorrect,
            response_time_ms: 0,
            points_awarded: pts,
            submitted_at: now,
          });
        }
        return {
          data: [
            {
              question_id: args.p_question_id,
              selected_option_id: args.p_selected_option_id,
              saved_at: now,
            },
          ],
          error: null,
        };
      }

      if (fnName === "submit_exam_session") {
        const session = gameSessions.find((s) => s.id === args.p_session_id);
        const participant = gameParticipants.find(
          (p) =>
            p.id === args.p_participant_id &&
            p.session_id === args.p_session_id &&
            p.session_token_hash === args.p_token_hash
        );
        if (!session || !participant) {
          return { data: null, error: { message: "Unauthorized" } };
        }
        if (participant.has_submitted_exam) {
          return {
            data: null,
            error: { message: "Exam has already been submitted" },
          };
        }

        const quizQuestions = questions.filter(
          (q) => q.quiz_id === session.quiz_id
        );
        const maxPossibleScore = quizQuestions.reduce(
          (acc, q) => acc + q.points,
          0
        );

        // Apply any answers passed in p_answers
        for (const item of args.p_answers ?? []) {
          const q = quizQuestions.find((qq) => qq.id === item.questionId);
          if (!q) continue;
          const isCorrect = q.correct_option_id === item.selectedOptionId;
          const pts = isCorrect ? q.points : 0;
          const existing = answers.find(
            (a) =>
              a.session_id === session.id &&
              a.participant_id === participant.id &&
              a.question_id === q.id
          );
          if (existing) {
            existing.selected_option_id = item.selectedOptionId;
            existing.is_correct = isCorrect;
            existing.points_awarded = pts;
          } else {
            answers.push({
              id: nextUuid(),
              session_id: session.id,
              participant_id: participant.id,
              question_id: q.id,
              selected_option_id: item.selectedOptionId,
              is_correct: isCorrect,
              response_time_ms: 0,
              points_awarded: pts,
              submitted_at: new Date().toISOString(),
            });
          }
        }

        const myAnswers = answers.filter(
          (a) =>
            a.session_id === session.id && a.participant_id === participant.id
        );
        const totalScore = myAnswers.reduce(
          (sum, a) => sum + (a.points_awarded ?? 0),
          0
        );
        const correctCount = myAnswers.filter((a) => a.is_correct).length;
        const now = new Date().toISOString();

        participant.score = totalScore;
        participant.correct_count = correctCount;
        participant.has_submitted_exam = true;
        participant.submitted_exam_at = now;

        return {
          data: [
            {
              participant_id: participant.id,
              total_score: totalScore,
              max_possible_score: maxPossibleScore,
              correct_count: correctCount,
              total_questions: quizQuestions.length,
              submitted_at: now,
            },
          ],
          error: null,
        };
      }

      if (fnName === "get_student_exam_questions") {
        const session = gameSessions.find((s) => s.id === args.p_session_id);
        const participant = gameParticipants.find(
          (p) =>
            p.id === args.p_participant_id &&
            p.session_id === args.p_session_id &&
            p.session_token_hash === args.p_token_hash
        );
        if (!session || !participant) {
          return { data: null, error: { message: "Unauthorized" } };
        }
        const quizQuestions = questions.filter(
          (q) => q.quiz_id === session.quiz_id
        );
        const rows = quizQuestions.map((q) => {
          const draft = answers.find(
            (a) =>
              a.session_id === session.id &&
              a.participant_id === participant.id &&
              a.question_id === q.id
          );
          return {
            question_id: q.id,
            quiz_id: q.quiz_id,
            question_text: q.question_text,
            question_type: q.question_type,
            order_index: q.order_index,
            time_limit_seconds: q.time_limit_seconds,
            points: q.points,
            media_url: q.media_url,
            options: q.options,
            saved_selected_option_id: draft?.selected_option_id ?? null,
          };
        });
        return { data: rows, error: null };
      }

      if (fnName === "get_active_session_question") {
        const session = gameSessions.find((s) => s.id === args.p_session_id);
        if (!session) return { data: [], error: null };
        const q = questions.find(
          (item) =>
            item.quiz_id === session.quiz_id &&
            item.order_index === session.current_question_index
        );
        if (!q) return { data: [], error: null };
        return {
          data: [
            {
              question_id: q.id,
              quiz_id: q.quiz_id,
              order_index: q.order_index,
              question_type: q.question_type,
              question_text: q.question_text,
              media_url: q.media_url,
              options: q.options,
              time_limit_seconds: q.time_limit_seconds,
              points: q.points,
            },
          ],
          error: null,
        };
      }

      if (fnName === "get_closed_question_reveal") {
        const session = gameSessions.find((s) => s.id === args.p_session_id);
        if (!session) return { data: [], error: null };
        const canReveal =
          session.status === "completed" ||
          session.question_phase === "question_closed" ||
          session.question_phase === "leaderboard";
        if (!canReveal) {
          return { data: [], error: null };
        }
        const q = questions.find(
          (item) =>
            item.quiz_id === session.quiz_id &&
            item.order_index === session.current_question_index
        );
        if (!q) return { data: [], error: null };
        const counts = {};
        for (const a of answers) {
          if (
            a.session_id === session.id &&
            a.question_id === q.id &&
            a.selected_option_id
          ) {
            counts[a.selected_option_id] =
              (counts[a.selected_option_id] ?? 0) + 1;
          }
        }
        return {
          data: [
            {
              question_id: q.id,
              order_index: q.order_index,
              correct_option_id: q.correct_option_id,
              explanation: q.explanation ?? null,
              option_counts: counts,
            },
          ],
          error: null,
        };
      }

      if (fnName === "get_public_session_overview") {
        const session = gameSessions.find((s) => s.id === args.p_session_id);
        if (!session) return { data: [], error: null };
        const quiz = quizzes.find((q) => q.id === session.quiz_id);
        const qCount = questions.filter(
          (q) => q.quiz_id === session.quiz_id
        ).length;
        return {
          data: [
            {
              session_id: session.id,
              quiz_id: session.quiz_id,
              quiz_title: quiz?.title ?? "Quiz",
              game_pin: session.game_pin,
              status: session.status,
              mode: session.mode ?? "individual",
              session_type: session.session_type,
              question_phase: session.question_phase,
              current_question_index: session.current_question_index,
              question_time_limit_override_seconds:
                session.question_time_limit_override_seconds,
              speed_bonus_enabled: session.speed_bonus_enabled,
              exam_duration_seconds: session.exam_duration_seconds,
              allow_late_join: session.allow_late_join,
              question_started_at: session.question_started_at,
              question_deadline_at: session.question_deadline_at,
              exam_deadline_at: session.exam_deadline_at,
              started_at: session.started_at,
              ended_at: session.ended_at,
              total_questions: qCount,
            },
          ],
          error: null,
        };
      }

      if (fnName === "get_student_current_question_submission") {
        const session = gameSessions.find((s) => s.id === args.p_session_id);
        const participant = gameParticipants.find(
          (p) =>
            p.id === args.p_participant_id &&
            p.session_id === args.p_session_id &&
            p.session_token_hash === args.p_token_hash
        );
        if (
          !session ||
          !participant ||
          session.session_type !== "live_competition"
        ) {
          return { data: [], error: null };
        }
        const q = questions.find(
          (item) =>
            item.quiz_id === session.quiz_id &&
            item.order_index === session.current_question_index
        );
        if (!q) return { data: [], error: null };
        const ans = answers.find(
          (a) =>
            a.session_id === session.id &&
            a.participant_id === participant.id &&
            a.question_id === q.id
        );
        if (!ans) return { data: [], error: null };
        const canReveal =
          session.status === "completed" ||
          session.question_phase === "question_closed" ||
          session.question_phase === "leaderboard" ||
          session.question_phase === "completed";
        return {
          data: [
            {
              question_id: q.id,
              selected_option_id: ans.selected_option_id,
              is_correct: canReveal ? ans.is_correct : null,
              points_awarded: canReveal ? ans.points_awarded : null,
            },
          ],
          error: null,
        };
      }

      throw new Error(`Unhandled RPC: ${fnName}`);
    },
  };

  const deps = {
    isConfigured: () => true,
    getSupabaseClient: async () => supabase,
    getCookieStore: async () => cookieStore,
  };

  return {
    supabase,
    deps,
    cookieStore,
    gameSessions,
    gameParticipants,
    answers,
    setActiveUser(userId) {
      activeUserId = userId;
    },
  };
}

describe("Phase 7 — Complete Live Multiplayer & Exam Mode Gameplay System", () => {
  it("1 & 2. creates a Live Competition session from a published quiz and guarantees 6-digit PIN uniqueness", async () => {
    const world = createInMemoryGameplayWorld(TEACHER_1);

    // Rejects draft quiz
    const draftRes = await createGameSession(
      { quizId: QUIZ_DRAFT, sessionType: "live_competition" },
      world.deps
    );
    assert.equal(draftRes.success, false);
    assert.equal(draftRes.error.code, "QUIZ_NOT_PUBLISHED");

    // Pre-populate a lobby session with PIN 111111 to verify collision retry
    world.gameSessions.push({
      id: "00000000-0000-4000-8000-000000000001",
      quiz_id: QUIZ_PUBLISHED,
      host_teacher_id: TEACHER_1,
      game_pin: "111111",
      status: "lobby",
    });

    let pinAttempt = 0;
    const collidingGenerator = () => {
      pinAttempt += 1;
      return pinAttempt === 1 ? "111111" : "654321";
    };

    const createRes = await createGameSession(
      {
        quizId: QUIZ_PUBLISHED,
        sessionType: "live_competition",
        speedBonusEnabled: true,
        allowLateJoin: true,
      },
      { ...world.deps, generatePin: collidingGenerator }
    );

    assert.equal(createRes.success, true);
    assert.equal(createRes.data.gamePin, "654321");
    assert.equal(createRes.data.sessionType, "live_competition");
    assert.equal(createRes.data.status, "lobby");
    assert.equal(createRes.data.questionPhase, "waiting");
    assert.equal(generateSixDigitPin().length, 6);
  });

  it("3, 4 & 5. handles student joining by PIN, rejects duplicate nicknames, and rejects invalid PINs", async () => {
    const world = createInMemoryGameplayWorld(TEACHER_1);
    const sessionRes = await createGameSession(
      { quizId: QUIZ_PUBLISHED, sessionType: "live_competition" },
      { ...world.deps, generatePin: () => "246810" }
    );
    assert.equal(sessionRes.success, true);

    // Invalid PIN format
    const badFormat = await registerStudentParticipantSession(
      { gamePin: "12AB", nickname: "Alice" },
      world.deps
    );
    assert.equal(badFormat.success, false);
    assert.equal(badFormat.error.code, "VALIDATION_ERROR");

    // Non-existent PIN
    const unknownPin = await registerStudentParticipantSession(
      { gamePin: "999999", nickname: "Alice" },
      world.deps
    );
    assert.equal(unknownPin.success, false);
    assert.equal(unknownPin.error.code, "SESSION_NOT_FOUND");

    // Valid student join
    const aliceJoin = await registerStudentParticipantSession(
      { gamePin: "246810", nickname: "Alice" },
      world.deps
    );
    assert.equal(aliceJoin.success, true);
    assert.equal(aliceJoin.data.nickname, "Alice");
    assert.equal(aliceJoin.data.sessionId, sessionRes.data.id);

    // Duplicate nickname (case-insensitive)
    const dupJoin = await registerStudentParticipantSession(
      { gamePin: "246810", nickname: "alice" },
      world.deps
    );
    assert.equal(dupJoin.success, false);
    assert.equal(dupJoin.error.code, "DUPLICATE_NICKNAME");
  });

  it("6, 7, 8, 9, 10, 11, 13 & 16. executes full Live Competition lifecycle: state transitions, answer submission, duplicate answer prevention, speed scoring, timer expiration, correct-answer protection, and leaderboard ranking", async () => {
    const world = createInMemoryGameplayWorld(TEACHER_1);
    const sessionRes = await createGameSession(
      {
        quizId: QUIZ_PUBLISHED,
        sessionType: "live_competition",
        speedBonusEnabled: true,
      },
      { ...world.deps, generatePin: () => "777888" }
    );
    assert.equal(sessionRes.success, true);
    const sessionId = sessionRes.data.id;

    // Join 2 students: Alice and Bob (keep isolated cookie stores)
    const aliceCookies = new Map();
    const bobCookies = new Map();
    const makeDepsForCookieMap = (map) => ({
      ...world.deps,
      getCookieStore: async () => ({
        get: (k) => (map.has(k) ? { value: map.get(k) } : undefined),
        set: (k, v) => map.set(k, v),
        delete: (k) => map.delete(k),
      }),
    });

    const aliceJoin = await registerStudentParticipantSession(
      { gamePin: "777888", nickname: "Alice" },
      makeDepsForCookieMap(aliceCookies)
    );
    const bobJoin = await registerStudentParticipantSession(
      { gamePin: "777888", nickname: "Bob" },
      makeDepsForCookieMap(bobCookies)
    );
    assert.equal(aliceJoin.success, true);
    assert.equal(bobJoin.success, true);

    // Start game session (lobby -> active, question_open on Q1)
    const startRes = await startGameSession(sessionId, world.deps);
    assert.equal(startRes.success, true);
    assert.equal(startRes.data.status, "active");
    assert.equal(startRes.data.questionPhase, "question_open");
    assert.equal(startRes.data.currentQuestionIndex, 0);
    assert.ok(startRes.data.questionDeadlineAt);
    assert.ok(computeRemainingSeconds(startRes.data.questionDeadlineAt) > 0);

    // 16. Verify correct answer is NOT exposed while question is open
    const projectorOpen = await getProjectorSessionSnapshot(
      sessionId,
      world.deps
    );
    assert.equal(projectorOpen.success, true);
    assert.equal(projectorOpen.data.closedReveal, null);
    assert.equal("correct_option_id" in projectorOpen.data.activeQuestion, false);

    const aliceSnapshotOpen = await getStudentGameplaySnapshot(
      sessionId,
      makeDepsForCookieMap(aliceCookies)
    );
    assert.equal(aliceSnapshotOpen.success, true);
    assert.equal(aliceSnapshotOpen.data.closedReveal, null);

    // 7, 10, 11. Alice submits fast correct answer (2000ms out of 20000ms -> 1000 + 450 = 1450 pts)
    const aliceAns = await submitLiveCompetitionAnswer(
      {
        sessionId,
        questionId: Q1_ID,
        selectedOptionId: OPT_Q1_B_CORRECT,
        responseTimeMs: 2000,
      },
      makeDepsForCookieMap(aliceCookies)
    );
    assert.equal(aliceAns.success, true);
    assert.equal(aliceAns.data.isCorrect, true);
    assert.equal(aliceAns.data.pointsAwarded, 1450);

    // 8. Duplicate answer prevention: Alice tries to answer Q1 again
    const aliceDupAns = await submitLiveCompetitionAnswer(
      {
        sessionId,
        questionId: Q1_ID,
        selectedOptionId: OPT_Q1_A,
        responseTimeMs: 3000,
      },
      makeDepsForCookieMap(aliceCookies)
    );
    assert.equal(aliceDupAns.success, false);
    assert.equal(aliceDupAns.error.code, "DUPLICATE_SUBMISSION");

    // Bob submits slower correct answer (10000ms out of 20000ms -> 1000 + 250 = 1250 pts)
    const bobAns = await submitLiveCompetitionAnswer(
      {
        sessionId,
        questionId: Q1_ID,
        selectedOptionId: OPT_Q1_B_CORRECT,
        responseTimeMs: 10000,
      },
      makeDepsForCookieMap(bobCookies)
    );
    assert.equal(bobAns.success, true);
    assert.equal(bobAns.data.pointsAwarded, 1250);

    // Teacher closes Q1 -> reveals stats & correct answer
    const closeRes = await updateLiveQuestionPhase(
      sessionId,
      "question_closed",
      world.deps
    );
    assert.equal(closeRes.success, true);
    assert.equal(closeRes.data.questionPhase, "question_closed");

    const projectorClosed = await getProjectorSessionSnapshot(
      sessionId,
      world.deps
    );
    assert.equal(projectorClosed.success, true);
    assert.equal(
      projectorClosed.data.closedReveal?.correctOptionId,
      OPT_Q1_B_CORRECT
    );
    assert.equal(
      projectorClosed.data.closedReveal?.optionCounts[OPT_Q1_B_CORRECT],
      2
    );

    // Teacher shows leaderboard -> Alice (#1, 1450) > Bob (#2, 1250)
    const lbPhaseRes = await updateLiveQuestionPhase(
      sessionId,
      "leaderboard",
      world.deps
    );
    assert.equal(lbPhaseRes.success, true);
    assert.equal(lbPhaseRes.data.questionPhase, "leaderboard");

    const hostDetail = await getTeacherHostedSessionDetail(
      sessionId,
      world.deps
    );
    assert.equal(hostDetail.success, true);
    assert.equal(hostDetail.data.leaderboard[0].nickname, "Alice");
    assert.equal(hostDetail.data.leaderboard[0].rank, 1);
    assert.equal(hostDetail.data.leaderboard[1].nickname, "Bob");
    assert.equal(hostDetail.data.leaderboard[1].rank, 2);

    // Pause and resume session
    const pauseRes = await togglePauseGameSession(sessionId, true, world.deps);
    assert.equal(pauseRes.success, true);
    assert.equal(pauseRes.data.status, "paused");

    const resumeRes = await togglePauseGameSession(
      sessionId,
      false,
      world.deps
    );
    assert.equal(resumeRes.success, true);
    assert.equal(resumeRes.data.status, "active");

    // Advance to Question 2
    const nextQRes = await advanceToNextQuestion(sessionId, world.deps);
    assert.equal(nextQRes.success, true);
    assert.equal(nextQRes.data.currentQuestionIndex, 1);
    assert.equal(nextQRes.data.questionPhase, "question_open");

    // 9. Simulate timer expiration on Q2 and verify answer is rejected
    world.gameSessions[0].question_deadline_at = new Date(
      Date.now() - 10000
    ).toISOString();

    const expiredAns = await submitLiveCompetitionAnswer(
      {
        sessionId,
        questionId: Q2_ID,
        selectedOptionId: OPT_Q2_A_CORRECT,
        responseTimeMs: 1000,
      },
      makeDepsForCookieMap(aliceCookies)
    );
    assert.equal(expiredAns.success, false);
    assert.equal(expiredAns.error.code, "DEADLINE_EXPIRED");

    // Advance past final question -> completes session
    const finishRes = await advanceToNextQuestion(sessionId, world.deps);
    assert.equal(finishRes.success, true);
    assert.equal(finishRes.data.status, "completed");
    assert.equal(finishRes.data.questionPhase, "completed");
  });

  it("12. executes full Exam Mode workflow: navigating questions, changing draft answers, submitting exam, and locking post-submission edits", async () => {
    const world = createInMemoryGameplayWorld(TEACHER_1);
    const examSessionRes = await createGameSession(
      {
        quizId: QUIZ_PUBLISHED,
        sessionType: "exam",
        examDurationSeconds: 1800,
      },
      { ...world.deps, generatePin: () => "555666" }
    );
    assert.equal(examSessionRes.success, true);
    const sessionId = examSessionRes.data.id;

    const studentJoin = await registerStudentParticipantSession(
      { gamePin: "555666", nickname: "Charlie" },
      world.deps
    );
    assert.equal(studentJoin.success, true);

    await startGameSession(sessionId, world.deps);

    // Student views all exam questions without answer keys
    const initialSnap = await getStudentGameplaySnapshot(sessionId, world.deps);
    assert.equal(initialSnap.success, true);
    assert.equal(initialSnap.data.examQuestions.length, 2);

    // Student selects wrong option on Q1, then changes mind to correct option before submitting
    const draft1 = await saveStudentExamDraftAnswer(
      {
        sessionId,
        questionId: Q1_ID,
        selectedOptionId: OPT_Q1_A,
      },
      world.deps
    );
    assert.equal(draft1.success, true);

    const draft1Update = await saveStudentExamDraftAnswer(
      {
        sessionId,
        questionId: Q1_ID,
        selectedOptionId: OPT_Q1_B_CORRECT,
      },
      world.deps
    );
    assert.equal(draft1Update.success, true);

    // Student selects wrong option on Q2
    await saveStudentExamDraftAnswer(
      {
        sessionId,
        questionId: Q2_ID,
        selectedOptionId: OPT_Q2_B,
      },
      world.deps
    );

    // Student submits final exam -> server evaluates Q1 (correct, 1000 pts) + Q2 (wrong, 0 pts)
    const submitRes = await submitStudentExam(
      { sessionId, answers: [] },
      world.deps
    );
    assert.equal(submitRes.success, true);
    assert.equal(submitRes.data.totalScore, 1000);
    assert.equal(submitRes.data.correctCount, 1);
    assert.equal(submitRes.data.totalQuestions, 2);

    // Duplicate exam submission is rejected
    const dupExamSubmit = await submitStudentExam(
      { sessionId, answers: [] },
      world.deps
    );
    assert.equal(dupExamSubmit.success, false);
    assert.equal(dupExamSubmit.error.code, "EXAM_ALREADY_SUBMITTED");

    // Attempting to modify a draft answer after exam submission is rejected
    const postSubmitEdit = await saveStudentExamDraftAnswer(
      {
        sessionId,
        questionId: Q2_ID,
        selectedOptionId: OPT_Q2_A_CORRECT,
      },
      world.deps
    );
    assert.equal(postSubmitEdit.success, false);
  });

  it("14 & 15. enforces teacher authorization and strict student session isolation", async () => {
    const world = createInMemoryGameplayWorld(TEACHER_1);
    const sessionRes = await createGameSession(
      { quizId: QUIZ_PUBLISHED, sessionType: "live_competition" },
      { ...world.deps, generatePin: () => "314159" }
    );
    assert.equal(sessionRes.success, true);
    const sessionId = sessionRes.data.id;

    const studentJoin = await registerStudentParticipantSession(
      { gamePin: "314159", nickname: "Delta" },
      world.deps
    );
    assert.equal(studentJoin.success, true);

    // 15. Student cannot access or submit for another participant ID
    const impersonationAttempt = await validateProtectedStudentOperation(
      {
        targetSessionId: sessionId,
        targetParticipantId: "88888888-8888-4888-8888-888888888888",
      },
      world.deps
    );
    assert.equal(impersonationAttempt.success, false);
    assert.equal(impersonationAttempt.error.code, "FORBIDDEN_IMPERSONATION");

    // 14. Switch active user to TEACHER_2 -> cannot start, end, or remove participants from TEACHER_1's session
    world.setActiveUser(TEACHER_2);

    const unauthorizedStart = await startGameSession(sessionId, world.deps);
    assert.equal(unauthorizedStart.success, false);
    assert.equal(unauthorizedStart.error.code, "FORBIDDEN_OWNERSHIP_MISMATCH");

    const unauthorizedEnd = await endGameSession(sessionId, world.deps);
    assert.equal(unauthorizedEnd.success, false);
    assert.equal(unauthorizedEnd.error.code, "FORBIDDEN_OWNERSHIP_MISMATCH");

    // Switch back to owning TEACHER_1 -> can remove participant & end session
    world.setActiveUser(TEACHER_1);
    const removeRes = await removeParticipantFromSession(
      sessionId,
      studentJoin.data.participantId,
      world.deps
    );
    assert.equal(removeRes.success, true);
    assert.equal(
      removeRes.data.removedParticipantId,
      studentJoin.data.participantId
    );

    // Verify deterministic leaderboard tie-breaking
    const ranked = computeRankedLeaderboard([
      {
        id: "p2",
        nickname: "SecondJoiner",
        score: 1000,
        streak: 1,
        correctCount: 1,
        hasSubmittedExam: false,
        joinedAt: "2026-11-04T10:05:00.000Z",
      },
      {
        id: "p1",
        nickname: "FirstJoiner",
        score: 1000,
        streak: 1,
        correctCount: 1,
        hasSubmittedExam: false,
        joinedAt: "2026-11-04T10:01:00.000Z",
      },
    ]);
    assert.equal(ranked[0].nickname, "FirstJoiner");
    assert.equal(ranked[0].rank, 1);
    assert.equal(ranked[1].nickname, "SecondJoiner");
    assert.equal(ranked[1].rank, 2);
  });
});
