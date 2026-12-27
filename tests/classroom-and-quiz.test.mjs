import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import {
  createClassroom,
  deleteClassroom,
  generateClassroomJoinCode,
  getTeacherClassroomById,
  listTeacherClassrooms,
  updateClassroom,
} from "@/lib/services/classroom.service";
import { getTeacherDashboardSummary } from "@/lib/services/dashboard.service";
import {
  addQuizQuestion,
  bulkAddQuizQuestions,
  createQuiz,
  deleteQuiz,
  deleteQuizQuestion,
  getQuizPreviewForTeacher,
  setQuizPublishStatus,
  updateQuiz,
  updateQuizQuestion,
} from "@/lib/services/quiz.service";
import {
  createClassroomSchema,
  updateClassroomSchema,
} from "@/lib/validations/classroom.schema";
import {
  createQuizSchema,
  parseBulkQuestionsText,
  quizQuestionSchema,
} from "@/lib/validations/quiz.schema";

const ROOT_DIR = process.cwd();
const PHASE6_MIGRATION_PATH = path.join(
  ROOT_DIR,
  "supabase/migrations/20261103000300_phase6_classroom_and_quiz_management.sql"
);

const TEACHER_A = "11111111-1111-4111-8111-111111111111";
const TEACHER_B = "22222222-2222-4222-8222-222222222222";
const CLASSROOM_1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const QUIZ_1 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const QUESTION_1 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

test("1. Classroom Validation & Join Code Generation (classroom.schema.ts)", () => {
  const joinCode = generateClassroomJoinCode(6);
  assert.match(joinCode, /^[A-Z0-9]{6}$/);

  const validClassroom = createClassroomSchema.safeParse({
    name: "  AP Calculus BC  ",
    subject: "Mathematics",
    gradeLevel: "Grade 12",
    description: "Advanced placement calculus cohort.",
  });
  assert.equal(validClassroom.success, true);
  assert.equal(validClassroom.data.name, "AP Calculus BC");

  // Strict schema rejects injected teacher_id / id fields
  const tamperedClassroom = createClassroomSchema.safeParse({
    name: "Biology 101",
    teacher_id: TEACHER_B,
  });
  assert.equal(tamperedClassroom.success, false);

  const tamperedUpdate = updateClassroomSchema.safeParse({
    name: "Biology 101",
    teacherId: TEACHER_B,
  });
  assert.equal(tamperedUpdate.success, false);
});

test("2. Classroom Service CRUD & Cross-Teacher Ownership Enforcement (classroom.service.ts)", async () => {
  // Reject payload attempting to inject teacherId
  const injectedCreate = await createClassroom(
    {
      name: "Physics",
      // @ts-expect-error Testing runtime ownership defense
      teacherId: TEACHER_B,
    },
    { isConfigured: () => true }
  );
  assert.equal(injectedCreate.success, false);
  assert.equal(injectedCreate.error.code, "FORBIDDEN_FIELD_MODIFICATION");

  // Create classroom for Teacher A
  let insertedClassroomPayload = null;
  const created = await createClassroom(
    {
      name: "AP Computer Science",
      subject: "Computer Science",
      gradeLevel: "Grade 11",
      description: "Data structures cohort",
    },
    {
      isConfigured: () => true,
      getSupabaseClient: async () => ({
        auth: {
          getUser: async () => ({
            data: { user: { id: TEACHER_A, email: "a@school.edu" } },
            error: null,
          }),
        },
        from: () => ({
          insert: (payload) => {
            insertedClassroomPayload = payload;
            return {
              select: () => ({
                single: async () => ({
                  data: {
                    id: CLASSROOM_1,
                    teacher_id: payload.teacher_id,
                    name: payload.name,
                    subject: payload.subject,
                    grade_level: payload.grade_level,
                    description: payload.description,
                    join_code: payload.join_code,
                    is_archived: false,
                    created_at: "2026-11-03T10:00:00Z",
                    updated_at: "2026-11-03T10:00:00Z",
                  },
                  error: null,
                }),
              }),
            };
          },
        }),
      }),
    }
  );

  assert.equal(created.success, true);
  assert.equal(insertedClassroomPayload.teacher_id, TEACHER_A);
  assert.equal(created.data.name, "AP Computer Science");
  assert.match(created.data.joinCode, /^[A-Z0-9]{6}$/);

  // Teacher A attempting to view Teacher B's classroom is blocked
  const crossView = await getTeacherClassroomById(CLASSROOM_1, {
    isConfigured: () => true,
    getSupabaseClient: async () => ({
      auth: {
        getUser: async () => ({
          data: { user: { id: TEACHER_A, email: "a@school.edu" } },
          error: null,
        }),
      },
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: {
                id: CLASSROOM_1,
                teacher_id: TEACHER_B,
                name: "Teacher B Private Cohort",
                subject: "Chemistry",
                grade_level: "Grade 10",
                description: null,
                join_code: "CHEM10",
                is_archived: false,
                created_at: "2026-11-03T10:00:00Z",
                updated_at: "2026-11-03T10:00:00Z",
              },
              error: null,
            }),
          }),
        }),
      }),
    }),
  });
  assert.equal(crossView.success, false);
  assert.equal(crossView.error.code, "FORBIDDEN_OWNERSHIP_MISMATCH");

  // Teacher A attempting to update or delete Teacher B's classroom is blocked
  const crossUpdate = await updateClassroom(
    CLASSROOM_1,
    { name: "Hijacked Name" },
    {
      isConfigured: () => true,
      getSupabaseClient: async () => ({
        auth: {
          getUser: async () => ({
            data: { user: { id: TEACHER_A, email: "a@school.edu" } },
            error: null,
          }),
        },
        from: () => ({
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { id: CLASSROOM_1, teacher_id: TEACHER_B },
                error: null,
              }),
            }),
          }),
        }),
      }),
    }
  );
  assert.equal(crossUpdate.success, false);
  assert.equal(crossUpdate.error.code, "FORBIDDEN_OWNERSHIP_MISMATCH");

  const crossDelete = await deleteClassroom(CLASSROOM_1, {
    isConfigured: () => true,
    getSupabaseClient: async () => ({
      auth: {
        getUser: async () => ({
          data: { user: { id: TEACHER_A, email: "a@school.edu" } },
          error: null,
        }),
      },
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: { id: CLASSROOM_1, teacher_id: TEACHER_B },
              error: null,
            }),
          }),
        }),
      }),
    }),
  });
  assert.equal(crossDelete.success, false);
  assert.equal(crossDelete.error.code, "FORBIDDEN_OWNERSHIP_MISMATCH");

  // List classrooms for Teacher A filters strictly to Teacher A's records
  const listed = await listTeacherClassrooms({
    isConfigured: () => true,
    getSupabaseClient: async () => ({
      auth: {
        getUser: async () => ({
          data: { user: { id: TEACHER_A, email: "a@school.edu" } },
          error: null,
        }),
      },
      from: (table) => {
        if (table === "classrooms") {
          return {
            select: () => ({
              eq: () => ({
                order: async () => ({
                  data: [
                    {
                      id: CLASSROOM_1,
                      teacher_id: TEACHER_A,
                      name: "AP Computer Science",
                      subject: "Computer Science",
                      grade_level: "Grade 11",
                      description: null,
                      join_code: "APCS11",
                      is_archived: false,
                      created_at: "2026-11-03T10:00:00Z",
                      updated_at: "2026-11-03T10:00:00Z",
                    },
                  ],
                  error: null,
                }),
              }),
            }),
          };
        }
        return {
          select: () => ({
            eq: async () => ({
              data: [{ id: QUIZ_1, classroom_id: CLASSROOM_1, teacher_id: TEACHER_A }],
              error: null,
            }),
          }),
        };
      },
    }),
  });
  assert.equal(listed.success, true);
  assert.equal(listed.data.length, 1);
  assert.equal(listed.data[0].quizCount, 1);
});

test("3. Quiz & MCQ Question Validation: Single Correct Answer, Options & Bounds (quiz.schema.ts)", () => {
  // Valid MCQ question with 4 options and 1 correct option
  const validMcq = quizQuestionSchema.safeParse({
    questionType: "multiple_choice",
    questionText: "What is the time complexity of binary search?",
    options: [
      { id: "opt-a", text: "O(1)" },
      { id: "opt-b", text: "O(log n)" },
      { id: "opt-c", text: "O(n)" },
      { id: "opt-d", text: "O(n log n)" },
    ],
    correctOptionId: "opt-b",
    timeLimitSeconds: 45,
    points: 1200,
    explanation: "Binary search halves the search space on each comparison.",
  });
  assert.equal(validMcq.success, true);

  // Reject question where `correctOptionId` does NOT match any option in `options`
  const missingCorrectOption = quizQuestionSchema.safeParse({
    questionType: "multiple_choice",
    questionText: "What is 2 + 2?",
    options: [
      { id: "opt-a", text: "3" },
      { id: "opt-b", text: "4" },
    ],
    correctOptionId: "opt-nonexistent",
    timeLimitSeconds: 30,
    points: 1000,
  });
  assert.equal(missingCorrectOption.success, false);

  // Reject question with fewer than 2 options
  const singleOption = quizQuestionSchema.safeParse({
    questionType: "multiple_choice",
    questionText: "Invalid single option question",
    options: [{ id: "opt-a", text: "Only one choice" }],
    correctOptionId: "opt-a",
    timeLimitSeconds: 30,
    points: 1000,
  });
  assert.equal(singleOption.success, false);

  // Reject question with duplicate option texts
  const duplicateTexts = quizQuestionSchema.safeParse({
    questionType: "multiple_choice",
    questionText: "Duplicate option texts check",
    options: [
      { id: "opt-a", text: "Same Answer" },
      { id: "opt-b", text: "same answer" },
    ],
    correctOptionId: "opt-a",
    timeLimitSeconds: 30,
    points: 1000,
  });
  assert.equal(duplicateTexts.success, false);

  // Reject invalid duration (< 5s or > 600s) or invalid points (> 10000)
  const outOfBounds = quizQuestionSchema.safeParse({
    questionType: "multiple_choice",
    questionText: "Invalid duration and points",
    options: [
      { id: "opt-a", text: "Choice A" },
      { id: "opt-b", text: "Choice B" },
    ],
    correctOptionId: "opt-a",
    timeLimitSeconds: 2,
    points: 50000,
  });
  assert.equal(outOfBounds.success, false);

  // Reject quiz creation with injected `teacher_id`
  const tamperedQuiz = createQuizSchema.safeParse({
    title: "Midterm Exam",
    teacher_id: TEACHER_B,
  });
  assert.equal(tamperedQuiz.success, false);
});

test("4. Quiz & Question Lifecycle: Draft/Published Rules, Ownership & Question Persistence (quiz.service.ts)", async () => {
  // Block assigning quiz to another teacher's classroom
  const crossClassroomQuiz = await createQuiz(
    {
      title: "Algorithms Quiz",
      classroomId: CLASSROOM_1,
    },
    {
      isConfigured: () => true,
      getSupabaseClient: async () => ({
        auth: {
          getUser: async () => ({
            data: { user: { id: TEACHER_A, email: "a@school.edu" } },
            error: null,
          }),
        },
        from: (table) => {
          assert.equal(table, "classrooms");
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: CLASSROOM_1,
                    teacher_id: TEACHER_B,
                    name: "Other Teacher Classroom",
                  },
                  error: null,
                }),
              }),
            }),
          };
        },
      }),
    }
  );
  assert.equal(crossClassroomQuiz.success, false);
  assert.equal(crossClassroomQuiz.error.code, "FORBIDDEN_OWNERSHIP_MISMATCH");

  // Prevent publishing a quiz that has 0 questions
  const emptyPublish = await setQuizPublishStatus(QUIZ_1, true, {
    isConfigured: () => true,
    getSupabaseClient: async () => ({
      auth: {
        getUser: async () => ({
          data: { user: { id: TEACHER_A, email: "a@school.edu" } },
          error: null,
        }),
      },
      from: (table) => {
        if (table === "quizzes") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: QUIZ_1,
                    teacher_id: TEACHER_A,
                    classroom_id: null,
                  },
                  error: null,
                }),
              }),
            }),
          };
        }
        return {
          select: () => ({
            eq: async () => ({ data: [], error: null }),
          }),
        };
      },
    }),
  });
  assert.equal(emptyPublish.success, false);
  assert.equal(emptyPublish.error.code, "QUIZ_EMPTY_PUBLISH_FORBIDDEN");

  // Add a valid MCQ question to Teacher A's quiz
  let savedQuestionRow = null;
  const addQResult = await addQuizQuestion(
    QUIZ_1,
    {
      questionType: "multiple_choice",
      questionText: "Which SQL feature enforces row-level tenant isolation?",
      options: [
        { id: "opt-a", text: "Row Level Security (RLS)" },
        { id: "opt-b", text: "CSV Export" },
        { id: "opt-c", text: "Unindexed Views" },
      ],
      correctOptionId: "opt-a",
      timeLimitSeconds: 40,
      points: 1500,
      explanation: "PostgreSQL RLS restricts rows per role and policy.",
    },
    {
      isConfigured: () => true,
      getSupabaseClient: async () => ({
        auth: {
          getUser: async () => ({
            data: { user: { id: TEACHER_A, email: "a@school.edu" } },
            error: null,
          }),
        },
        from: (table) => {
          if (table === "quizzes") {
            return {
              select: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: { id: QUIZ_1, teacher_id: TEACHER_A },
                    error: null,
                  }),
                }),
              }),
              update: () => ({
                eq: () => ({
                  eq: async () => ({ error: null }),
                }),
              }),
            };
          }
          return {
            select: () => ({
              eq: () => ({
                order: () => ({
                  limit: async () => ({ data: [], error: null }),
                }),
              }),
            }),
            insert: (payload) => {
              savedQuestionRow = payload;
              return {
                select: () => ({
                  single: async () => ({
                    data: {
                      id: QUESTION_1,
                      ...payload,
                      created_at: "2026-11-03T11:00:00Z",
                      updated_at: "2026-11-03T11:00:00Z",
                    },
                    error: null,
                  }),
                }),
              };
            },
          };
        },
      }),
    }
  );

  assert.equal(addQResult.success, true);
  assert.equal(savedQuestionRow.order_index, 0);
  assert.equal(savedQuestionRow.correct_option_id, "opt-a");
  assert.equal(savedQuestionRow.time_limit_seconds, 40);
  assert.equal(savedQuestionRow.points, 1500);
  assert.equal(addQResult.data.options.length, 3);

  // Update the question and verify ownership check
  const updateQResult = await updateQuizQuestion(
    QUIZ_1,
    QUESTION_1,
    {
      questionType: "multiple_choice",
      questionText: "Updated question prompt?",
      options: [
        { id: "opt-a", text: "Option A" },
        { id: "opt-b", text: "Option B" },
      ],
      correctOptionId: "opt-b",
      timeLimitSeconds: 60,
      points: 2000,
    },
    {
      isConfigured: () => true,
      getSupabaseClient: async () => ({
        auth: {
          getUser: async () => ({
            data: { user: { id: TEACHER_A, email: "a@school.edu" } },
            error: null,
          }),
        },
        from: (table) => {
          if (table === "quizzes") {
            return {
              select: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: { id: QUIZ_1, teacher_id: TEACHER_A },
                    error: null,
                  }),
                }),
              }),
              update: () => ({
                eq: () => ({
                  eq: async () => ({ error: null }),
                }),
              }),
            };
          }
          return {
            update: (payload) => ({
              eq: () => ({
                eq: () => ({
                  select: () => ({
                    single: async () => ({
                      data: {
                        id: QUESTION_1,
                        quiz_id: QUIZ_1,
                        order_index: 0,
                        ...payload,
                        created_at: "2026-11-03T11:00:00Z",
                      },
                      error: null,
                    }),
                  }),
                }),
              }),
            }),
          };
        },
      }),
    }
  );

  assert.equal(updateQResult.success, true);
  assert.equal(updateQResult.data.correctOptionId, "opt-b");
  assert.equal(updateQResult.data.timeLimitSeconds, 60);
  assert.equal(updateQResult.data.points, 2000);

  // Deleting the last question automatically reverts `is_published` to false
  let quizUpdateAfterLastQuestionDelete = null;
  const deleteQResult = await deleteQuizQuestion(QUIZ_1, QUESTION_1, {
    isConfigured: () => true,
    getSupabaseClient: async () => ({
      auth: {
        getUser: async () => ({
          data: { user: { id: TEACHER_A, email: "a@school.edu" } },
          error: null,
        }),
      },
      from: (table) => {
        if (table === "quizzes") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { id: QUIZ_1, teacher_id: TEACHER_A },
                  error: null,
                }),
              }),
            }),
            update: (payload) => {
              quizUpdateAfterLastQuestionDelete = payload;
              return {
                eq: () => ({
                  eq: async () => ({ error: null }),
                }),
              };
            },
          };
        }
        return {
          delete: () => ({
            eq: () => ({
              eq: async () => ({ error: null }),
            }),
          }),
          select: () => ({
            eq: () => ({
              order: async () => ({ data: [], error: null }),
            }),
          }),
        };
      },
    }),
  });

  assert.equal(deleteQResult.success, true);
  assert.equal(quizUpdateAfterLastQuestionDelete.is_published, false);

  // Reject cross-teacher updateQuiz and deleteQuiz attempts
  const crossUpdateQuiz = await updateQuiz(
    QUIZ_1,
    { title: "Unauthorized Edit" },
    {
      isConfigured: () => true,
      getSupabaseClient: async () => ({
        auth: {
          getUser: async () => ({
            data: { user: { id: TEACHER_A, email: "a@school.edu" } },
            error: null,
          }),
        },
        from: () => ({
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { id: QUIZ_1, teacher_id: TEACHER_B, is_published: false },
                error: null,
              }),
            }),
          }),
        }),
      }),
    }
  );
  assert.equal(crossUpdateQuiz.success, false);
  assert.equal(crossUpdateQuiz.error.code, "FORBIDDEN_OWNERSHIP_MISMATCH");

  const crossDeleteQuiz = await deleteQuiz(QUIZ_1, {
    isConfigured: () => true,
    getSupabaseClient: async () => ({
      auth: {
        getUser: async () => ({
          data: { user: { id: TEACHER_A, email: "a@school.edu" } },
          error: null,
        }),
      },
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: { id: QUIZ_1, teacher_id: TEACHER_B },
              error: null,
            }),
          }),
        }),
      }),
    }),
  });
  assert.equal(crossDeleteQuiz.success, false);
  assert.equal(crossDeleteQuiz.error.code, "FORBIDDEN_OWNERSHIP_MISMATCH");
});

test("5. Quiz Preview & Answer Key Sanitization (getQuizPreviewForTeacher)", async () => {
  const previewResult = await getQuizPreviewForTeacher(QUIZ_1, {
    isConfigured: () => true,
    getSupabaseClient: async () => ({
      auth: {
        getUser: async () => ({
          data: { user: { id: TEACHER_A, email: "a@school.edu" } },
          error: null,
        }),
      },
      from: (table) => {
        if (table === "quizzes") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: QUIZ_1,
                    teacher_id: TEACHER_A,
                    classroom_id: null,
                    title: "Security Architecture Quiz",
                    description: "Verify student sanitization.",
                    category: "Security",
                    is_published: true,
                    shuffle_questions: false,
                    shuffle_options: false,
                    default_time_limit_seconds: 30,
                    default_points: 1000,
                    created_at: "2026-11-03T10:00:00Z",
                    updated_at: "2026-11-03T12:00:00Z",
                  },
                  error: null,
                }),
              }),
            }),
          };
        }
        return {
          select: () => ({
            eq: () => ({
              order: async () => ({
                data: [
                  {
                    id: QUESTION_1,
                    quiz_id: QUIZ_1,
                    order_index: 0,
                    question_type: "multiple_choice",
                    question_text: "Where are correct answers evaluated?",
                    media_url: null,
                    options: [
                      { id: "opt-a", text: "On the server via RPC" },
                      { id: "opt-b", text: "In browser localStorage" },
                    ],
                    correct_option_id: "opt-a",
                    explanation: "Never expose correct_option_id to clients.",
                    time_limit_seconds: 25,
                    points: 1000,
                    created_at: "2026-11-03T10:00:00Z",
                    updated_at: "2026-11-03T10:00:00Z",
                  },
                ],
                error: null,
              }),
            }),
          }),
        };
      },
    }),
  });

  assert.equal(previewResult.success, true);
  assert.equal(previewResult.data.teacherQuestions.length, 1);
  assert.equal(previewResult.data.sanitizedStudentQuestions.length, 1);

  const teacherQ = previewResult.data.teacherQuestions[0];
  const studentQ = previewResult.data.sanitizedStudentQuestions[0];

  // Teacher view retains answer key
  assert.equal(teacherQ.correctOptionId, "opt-a");
  assert.equal(
    teacherQ.explanation,
    "Never expose correct_option_id to clients."
  );

  // Sanitized student view strictly strips correct_option_id, correctOptionId, and explanation
  assert.equal("correct_option_id" in studentQ, false);
  assert.equal("correctOptionId" in studentQ, false);
  assert.equal("explanation" in studentQ, false);
  assert.equal(studentQ.options.length, 2);
});

test("6. Teacher Dashboard Summary Aggregation (dashboard.service.ts)", async () => {
  const summaryResult = await getTeacherDashboardSummary({
    isConfigured: () => true,
    getSupabaseClient: async () => ({
      auth: {
        getUser: async () => ({
          data: { user: { id: TEACHER_A, email: "a@school.edu" } },
          error: null,
        }),
      },
      from: (table) => {
        if (table === "classrooms") {
          const rows = [
            {
              id: CLASSROOM_1,
              teacher_id: TEACHER_A,
              name: "CS 101",
              subject: "Computer Science",
              grade_level: "Undergraduate",
              description: null,
              join_code: "CS101A",
              is_archived: false,
              created_at: "2026-11-03T08:00:00Z",
              updated_at: "2026-11-03T11:00:00Z",
            },
          ];
          return {
            select: () => ({
              eq: () => ({
                order: async () => ({ data: rows, error: null }),
                then: (resolve) => resolve({ data: rows, error: null }),
              }),
            }),
          };
        }

        if (table === "quizzes") {
          const rows = [
            {
              id: QUIZ_1,
              teacher_id: TEACHER_A,
              classroom_id: CLASSROOM_1,
              title: "Week 1 Quiz",
              description: null,
              category: "Intro",
              is_published: true,
              shuffle_questions: false,
              shuffle_options: false,
              default_time_limit_seconds: 30,
              default_points: 1000,
              created_at: "2026-11-03T09:00:00Z",
              updated_at: "2026-11-03T12:00:00Z",
            },
            {
              id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
              teacher_id: TEACHER_A,
              classroom_id: null,
              title: "Draft Final Exam",
              description: null,
              category: "Final",
              is_published: false,
              shuffle_questions: true,
              shuffle_options: true,
              default_time_limit_seconds: 45,
              default_points: 1000,
              created_at: "2026-11-03T09:30:00Z",
              updated_at: "2026-11-03T10:30:00Z",
            },
          ];
          return {
            select: () => ({
              eq: () => ({
                order: async () => ({ data: rows, error: null }),
                then: (resolve) => resolve({ data: rows, error: null }),
              }),
            }),
          };
        }

        return {
          select: () => ({
            in: async () => ({
              data: [
                { id: QUESTION_1, quiz_id: QUIZ_1, points: 1000 },
                {
                  id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
                  quiz_id: QUIZ_1,
                  points: 1000,
                },
              ],
              error: null,
            }),
          }),
        };
      },
    }),
  });

  assert.equal(summaryResult.success, true);
  assert.equal(summaryResult.data.totalClassrooms, 1);
  assert.equal(summaryResult.data.activeClassrooms, 1);
  assert.equal(summaryResult.data.totalQuizzes, 2);
  assert.equal(summaryResult.data.publishedQuizzes, 1);
  assert.equal(summaryResult.data.draftQuizzes, 1);
  assert.equal(summaryResult.data.totalQuestions, 2);
  assert.equal(summaryResult.data.recentActivity.length, 3);
  assert.equal(summaryResult.data.recentActivity[0].title, "Week 1 Quiz");
});

test("7. Phase 6 SQL Migration Integrity Verification", () => {
  const phase6Sql = fs.readFileSync(PHASE6_MIGRATION_PATH, "utf8");

  assert.match(
    phase6Sql,
    /alter\s+table\s+public\.classrooms\s+add\s+column\s+if\s+not\s+exists\s+description\s+text/i
  );
  assert.match(
    phase6Sql,
    /create\s+or\s+replace\s+function\s+public\.enforce_classroom_ownership_immutability/i
  );
  assert.match(
    phase6Sql,
    /create\s+or\s+replace\s+function\s+public\.enforce_quiz_ownership_and_classroom_integrity/i
  );
  assert.match(
    phase6Sql,
    /create\s+or\s+replace\s+function\s+public\.validate_question_options_and_correct_answer/i
  );
  assert.match(
    phase6Sql,
    /revoke\s+all\s+on\s+function\s+public\.validate_question_options_and_correct_answer\(\)\s+from\s+public/i
  );
});

test("8. Bulk Question Import Parser & Service (parseBulkQuestionsText & bulkAddQuizQuestions)", async () => {
  const sampleText = `Q1. What is the time complexity of binary search?
A. O(n)
B. O(log n)
C. O(n²)
D. O(1)
ANSWER: B
EXPLANATION: Binary search repeatedly divides the search space in half.

Q2. Which data structure follows FIFO?
A. Stack
B. Queue
C. Tree
D. Graph
ANSWER: B
EXPLANATION: A queue follows First In, First Out.

Q3. Which language is commonly used for AI development?
A. HTML
B. CSS
C. Python
D. XML
ANSWER: C`;

  const parsed = parseBulkQuestionsText(sampleText, {
    defaultTimeLimitSeconds: 30,
    defaultPoints: 1000,
  });

  assert.equal(parsed.success, true);
  assert.equal(parsed.data.length, 3);

  assert.equal(
    parsed.data[0].questionText,
    "What is the time complexity of binary search?"
  );
  assert.equal(parsed.data[0].correctOptionId, "opt-b");
  assert.equal(
    parsed.data[0].explanation,
    "Binary search repeatedly divides the search space in half."
  );

  assert.equal(
    parsed.data[1].questionText,
    "Which data structure follows FIFO?"
  );
  assert.equal(parsed.data[1].correctOptionId, "opt-b");

  assert.equal(
    parsed.data[2].questionText,
    "Which language is commonly used for AI development?"
  );
  assert.equal(parsed.data[2].correctOptionId, "opt-c");
  assert.equal(parsed.data[2].explanation, null);

  // Reject block with invalid ANSWER letter
  const invalidAnswerLetter = parseBulkQuestionsText(`Q1. Sample question?
A. Option 1
B. Option 2
ANSWER: D`);
  assert.equal(invalidAnswerLetter.success, false);
  assert.match(invalidAnswerLetter.error.message, /does not match any provided option/i);

  // Verify bulkAddQuizQuestions service persists all 3 questions with sequential order_index
  let insertedBatch = null;
  const bulkResult = await bulkAddQuizQuestions(
    QUIZ_1,
    {
      rawText: sampleText,
      defaultTimeLimitSeconds: 35,
      defaultPoints: 1200,
    },
    {
      isConfigured: () => true,
      getSupabaseClient: async () => ({
        auth: {
          getUser: async () => ({
            data: { user: { id: TEACHER_A, email: "a@school.edu" } },
            error: null,
          }),
        },
        from: (table) => {
          if (table === "quizzes") {
            return {
              select: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: {
                      id: QUIZ_1,
                      teacher_id: TEACHER_A,
                      default_time_limit_seconds: 30,
                      default_points: 1000,
                    },
                    error: null,
                  }),
                }),
              }),
              update: () => ({
                eq: () => ({
                  eq: async () => ({ error: null }),
                }),
              }),
            };
          }
          return {
            select: () => ({
              eq: () => ({
                order: () => ({
                  limit: async () => ({
                    data: [{ order_index: 1 }],
                    error: null,
                  }),
                }),
              }),
            }),
            insert: (rows) => {
              insertedBatch = rows;
              return {
                select: async () => ({
                  data: rows.map((r, i) => ({
                    id: `11111111-2222-4333-8444-00000000000${i + 1}`,
                    ...r,
                    created_at: "2026-11-04T00:00:00Z",
                    updated_at: "2026-11-04T00:00:00Z",
                  })),
                  error: null,
                }),
              };
            },
          };
        },
      }),
    }
  );

  assert.equal(bulkResult.success, true);
  assert.equal(bulkResult.data.length, 3);
  assert.equal(insertedBatch[0].order_index, 2);
  assert.equal(insertedBatch[1].order_index, 3);
  assert.equal(insertedBatch[2].order_index, 4);
  assert.equal(bulkResult.data[0].timeLimitSeconds, 35);
  assert.equal(bulkResult.data[0].points, 1200);
});

test("9. Classroom Service falls back cleanly when `classrooms.description` is missing from schema cache (PGRST204)", async () => {
  const schemaCacheError = {
    code: "PGRST204",
    message:
      "Could not find the 'description' column of 'classrooms' in the schema cache",
  };

  const legacyRow = {
    id: CLASSROOM_1,
    teacher_id: TEACHER_A,
    name: "sk1",
    subject: "eng",
    grade_level: "12",
    join_code: "ENG12A",
    is_archived: false,
    created_at: "2026-12-27T00:00:00Z",
    updated_at: "2026-12-27T00:00:00Z",
  };

  const createPayloads = [];
  const updatePayloads = [];

  const mockSupabase = {
    auth: {
      getUser: async () => ({
        data: {
          user: {
            id: TEACHER_A,
            email: "sai@mariaquiz.edu",
            user_metadata: { role: "teacher" },
          },
        },
        error: null,
      }),
    },
    from: (table) => {
      if (table === "quizzes" || table === "questions") {
        const b = {
          select: () => b,
          eq: () => b,
          in: () => b,
          order: async () => ({ data: [], error: null }),
          then: (resolve, reject) =>
            Promise.resolve({ data: [], error: null }).then(resolve, reject),
        };
        return b;
      }

      let mode = "select";
      let selectedCols = "";
      let payload = null;
      const b = {
        select: (cols = "") => {
          selectedCols = cols;
          return b;
        },
        insert: (p) => {
          mode = "insert";
          payload = p;
          createPayloads.push(p);
          return b;
        },
        update: (p) => {
          mode = "update";
          payload = p;
          updatePayloads.push(p);
          return b;
        },
        eq: () => b,
        order: async () => {
          if (selectedCols.includes("description")) {
            return { data: null, error: schemaCacheError };
          }
          return { data: [legacyRow], error: null };
        },
        maybeSingle: async () => {
          if (selectedCols.includes("description")) {
            return { data: null, error: schemaCacheError };
          }
          return { data: legacyRow, error: null };
        },
        single: async () => {
          if (
            selectedCols.includes("description") ||
            (payload && "description" in payload)
          ) {
            return { data: null, error: schemaCacheError };
          }
          if (mode === "insert" || mode === "update") {
            return {
              data: { ...legacyRow, ...payload },
              error: null,
            };
          }
          return { data: legacyRow, error: null };
        },
      };
      return b;
    },
  };

  const deps = {
    isConfigured: () => true,
    getSupabaseClient: async () => mockSupabase,
  };

  // 1. createClassroom retries without description
  const created = await createClassroom(
    {
      name: "sk1",
      subject: "eng",
      gradeLevel: "12",
      description: "Optional notes",
    },
    deps
  );
  assert.equal(created.success, true);
  assert.equal(created.data.name, "sk1");
  assert.equal(created.data.description, null);
  assert.equal("description" in createPayloads[0], true);
  assert.equal("description" in createPayloads[1], false);

  // 2. listTeacherClassrooms retries without description
  const listed = await listTeacherClassrooms(deps);
  assert.equal(listed.success, true);
  assert.equal(listed.data.length, 1);
  assert.equal(listed.data[0].description, null);

  // 3. getTeacherClassroomById retries without description
  const fetched = await getTeacherClassroomById(CLASSROOM_1, deps);
  assert.equal(fetched.success, true);
  assert.equal(fetched.data.id, CLASSROOM_1);
  assert.equal(fetched.data.description, null);

  // 4. updateClassroom retries without description
  const updated = await updateClassroom(
    CLASSROOM_1,
    {
      name: "sk1-updated",
      subject: "eng",
      gradeLevel: "12",
      description: "Updated notes",
      isArchived: false,
    },
    deps
  );
  assert.equal(updated.success, true);
  assert.equal(updated.data.name, "sk1-updated");
  assert.equal("description" in updatePayloads[0], true);
  assert.equal("description" in updatePayloads[1], false);

  // Verify Phase 6 SQL migration includes PostgREST schema reload
  const phase6Sql = fs.readFileSync(PHASE6_MIGRATION_PATH, "utf8");
  assert.match(phase6Sql, /notify\s+pgrst,\s*'reload\s+schema'/i);
});

