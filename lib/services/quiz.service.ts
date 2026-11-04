import type { SupabaseClient } from "@supabase/supabase-js";

import { isSupabaseConfigured } from "@/lib/supabase/env";
import {
  sanitizeQuestionForStudent,
  verifyTeacherOwnership,
} from "@/lib/supabase/game-security";
import { createClient } from "@/lib/supabase/server";
import {
  createQuizSchema,
  parseBulkQuestionsText,
  questionIdSchema,
  quizIdSchema,
  quizQuestionSchema,
  updateQuizSchema,
  type CreateQuizInput,
  type QuizQuestionInput,
  type UpdateQuizInput,
} from "@/lib/validations/quiz.schema";
import type {
  Database,
  QuestionOption,
  QuizDetailRecord,
  QuizPreviewRecord,
  QuizQuestionRecord,
  QuizSummaryRecord,
  ServiceResult,
} from "@/types";

if (typeof window !== "undefined") {
  throw new Error(
    "Security Violation: lib/services/quiz.service.ts must only be executed on the server."
  );
}

export interface QuizServiceDependencies {
  readonly getSupabaseClient?: () => Promise<SupabaseClient<Database>>;
  readonly isConfigured?: () => boolean;
}

type QuizRow = Database["public"]["Tables"]["quizzes"]["Row"];
type QuestionRow = Database["public"]["Tables"]["questions"]["Row"];

function parseQuestionOptions(raw: unknown): readonly QuestionOption[] {
  if (!Array.isArray(raw)) {
    return [];
  }

  const options: QuestionOption[] = [];
  for (const item of raw) {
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
  return options;
}

function mapQuestionRow(row: QuestionRow): QuizQuestionRecord {
  return {
    id: row.id,
    quizId: row.quiz_id,
    orderIndex: row.order_index,
    questionType: row.question_type,
    questionText: row.question_text,
    mediaUrl: row.media_url ?? null,
    options: parseQuestionOptions(row.options),
    correctOptionId: row.correct_option_id,
    explanation: row.explanation ?? null,
    timeLimitSeconds: row.time_limit_seconds,
    points: row.points,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapQuizSummaryRow(
  row: QuizRow,
  meta: {
    readonly classroomName: string | null;
    readonly questionCount: number;
    readonly totalPoints: number;
  }
): QuizSummaryRecord {
  return {
    id: row.id,
    teacherId: row.teacher_id,
    classroomId: row.classroom_id ?? null,
    classroomName: meta.classroomName,
    title: row.title,
    description: row.description ?? null,
    category: row.category ?? null,
    isPublished: Boolean(row.is_published),
    shuffleQuestions: Boolean(row.shuffle_questions),
    shuffleOptions: Boolean(row.shuffle_options),
    defaultTimeLimitSeconds: row.default_time_limit_seconds,
    defaultPoints: row.default_points,
    questionCount: meta.questionCount,
    totalPoints: meta.totalPoints,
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
        message: "You must be signed in as a teacher to manage quizzes.",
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

async function verifyClassroomBelongsToTeacher(
  supabase: SupabaseClient<Database>,
  classroomId: string,
  teacherId: string
): Promise<ServiceResult<string>> {
  const { data: classroom, error } = await supabase
    .from("classrooms")
    .select("id, teacher_id, name")
    .eq("id", classroomId)
    .maybeSingle();

  if (error) {
    return {
      success: false,
      error: {
        code: "CLASSROOM_VERIFY_FAILED",
        message: error.message,
      },
    };
  }

  if (!classroom) {
    return {
      success: false,
      error: {
        code: "CLASSROOM_NOT_FOUND",
        message: "Selected classroom does not exist.",
      },
    };
  }

  if (
    !verifyTeacherOwnership({
      authenticatedTeacherId: teacherId,
      resourceOwnerTeacherId: classroom.teacher_id,
    })
  ) {
    return {
      success: false,
      error: {
        code: "FORBIDDEN_OWNERSHIP_MISMATCH",
        message:
          "Unauthorized: Cannot assign a quiz to a classroom owned by another teacher.",
      },
    };
  }

  return {
    success: true,
    data: classroom.name,
  };
}

/**
 * Lists all quizzes owned by the authenticated teacher, enriched with classroom
 * names, question counts, and total point values.
 */
export async function listTeacherQuizzes(
  deps: QuizServiceDependencies = {}
): Promise<ServiceResult<readonly QuizSummaryRecord[]>> {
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
    if (!authResult.success) {
      return authResult;
    }
    const teacherId = authResult.data;

    const { data: quizzesData, error: quizzesError } = await supabase
      .from("quizzes")
      .select(
        "id, teacher_id, classroom_id, title, description, category, is_published, shuffle_questions, shuffle_options, default_time_limit_seconds, default_points, created_at, updated_at"
      )
      .eq("teacher_id", teacherId)
      .order("updated_at", { ascending: false });

    if (quizzesError) {
      return {
        success: false,
        error: {
          code: "QUIZZES_FETCH_FAILED",
          message: quizzesError.message,
        },
      };
    }

    const safeQuizzes = (quizzesData ?? []).filter((row) =>
      verifyTeacherOwnership({
        authenticatedTeacherId: teacherId,
        resourceOwnerTeacherId: row.teacher_id,
      })
    );

    const { data: classroomsData } = await supabase
      .from("classrooms")
      .select("id, teacher_id, name")
      .eq("teacher_id", teacherId);

    const classroomNameById = new Map<string, string>();
    for (const c of classroomsData ?? []) {
      if (c.teacher_id === teacherId) {
        classroomNameById.set(c.id, c.name);
      }
    }

    const quizIds = safeQuizzes.map((q) => q.id);
    const questionStatsByQuiz = new Map<
      string,
      { count: number; totalPoints: number }
    >();

    if (quizIds.length > 0) {
      const { data: questionsData } = await supabase
        .from("questions")
        .select("id, quiz_id, points")
        .in("quiz_id", quizIds);

      for (const qRow of questionsData ?? []) {
        const current = questionStatsByQuiz.get(qRow.quiz_id) ?? {
          count: 0,
          totalPoints: 0,
        };
        questionStatsByQuiz.set(qRow.quiz_id, {
          count: current.count + 1,
          totalPoints: current.totalPoints + (qRow.points ?? 0),
        });
      }
    }

    return {
      success: true,
      data: safeQuizzes.map((row) => {
        const stats = questionStatsByQuiz.get(row.id) ?? {
          count: 0,
          totalPoints: 0,
        };
        return mapQuizSummaryRow(row, {
          classroomName: row.classroom_id
            ? (classroomNameById.get(row.classroom_id) ?? null)
            : null,
          questionCount: stats.count,
          totalPoints: stats.totalPoints,
        });
      }),
    };
  } catch (err) {
    const rawMsg =
      err instanceof Error ? err.message : "Failed to load quizzes.";
    return {
      success: false,
      error: {
        code: "QUIZ_SERVICE_ERROR",
        message: rawMsg,
      },
    };
  }
}

/**
 * Retrieves a single teacher-owned quiz by ID along with its ordered questions.
 */
export async function getTeacherQuizById(
  quizId: string,
  deps: QuizServiceDependencies = {}
): Promise<ServiceResult<QuizDetailRecord>> {
  const idParsed = quizIdSchema.safeParse(quizId);
  if (!idParsed.success) {
    return {
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message: idParsed.error.issues[0]?.message ?? "Invalid quiz ID.",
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
    if (!authResult.success) {
      return authResult;
    }
    const teacherId = authResult.data;

    const { data: quiz, error: quizError } = await supabase
      .from("quizzes")
      .select(
        "id, teacher_id, classroom_id, title, description, category, is_published, shuffle_questions, shuffle_options, default_time_limit_seconds, default_points, created_at, updated_at"
      )
      .eq("id", idParsed.data)
      .maybeSingle();

    if (quizError) {
      return {
        success: false,
        error: {
          code: "QUIZ_FETCH_FAILED",
          message: quizError.message,
        },
      };
    }

    if (!quiz) {
      return {
        success: false,
        error: {
          code: "QUIZ_NOT_FOUND",
          message: "Quiz not found or you do not have permission to view it.",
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
          message:
            "Unauthorized: You do not have access to another teacher's quiz.",
        },
      };
    }

    let classroomName: string | null = null;
    if (quiz.classroom_id) {
      const { data: classroom } = await supabase
        .from("classrooms")
        .select("id, teacher_id, name")
        .eq("id", quiz.classroom_id)
        .maybeSingle();
      if (classroom && classroom.teacher_id === teacherId) {
        classroomName = classroom.name;
      }
    }

    const { data: questionsData, error: questionsError } = await supabase
      .from("questions")
      .select(
        "id, quiz_id, order_index, question_type, question_text, media_url, options, correct_option_id, explanation, time_limit_seconds, points, created_at, updated_at"
      )
      .eq("quiz_id", quiz.id)
      .order("order_index", { ascending: true });

    if (questionsError) {
      return {
        success: false,
        error: {
          code: "QUESTIONS_FETCH_FAILED",
          message: questionsError.message,
        },
      };
    }

    const questions = (questionsData ?? []).map(mapQuestionRow);
    const totalPoints = questions.reduce((sum, q) => sum + q.points, 0);

    return {
      success: true,
      data: {
        ...mapQuizSummaryRow(quiz, {
          classroomName,
          questionCount: questions.length,
          totalPoints,
        }),
        questions,
      },
    };
  } catch (err) {
    const rawMsg =
      err instanceof Error ? err.message : "Failed to load quiz details.";
    return {
      success: false,
      error: {
        code: "QUIZ_SERVICE_ERROR",
        message: rawMsg,
      },
    };
  }
}

/**
 * Creates a new quiz owned by the authenticated teacher.
 */
export async function createQuiz(
  input: CreateQuizInput,
  deps: QuizServiceDependencies = {}
): Promise<ServiceResult<QuizSummaryRecord>> {
  if (
    input &&
    typeof input === "object" &&
    ("teacherId" in input || "teacher_id" in input || "id" in input)
  ) {
    return {
      success: false,
      error: {
        code: "FORBIDDEN_FIELD_MODIFICATION",
        message:
          "Security Violation: Quiz owner and ID are assigned exclusively by the server.",
      },
    };
  }

  const parsed = createQuizSchema.safeParse(input);
  if (!parsed.success) {
    const fieldErrors = parsed.error.flatten().fieldErrors;
    const firstError =
      Object.values(fieldErrors).flat()[0] ?? "Invalid quiz details provided.";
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
    if (!authResult.success) {
      return authResult;
    }
    const teacherId = authResult.data;

    let classroomName: string | null = null;
    if (parsed.data.classroomId) {
      const classroomVerify = await verifyClassroomBelongsToTeacher(
        supabase,
        parsed.data.classroomId,
        teacherId
      );
      if (!classroomVerify.success) {
        return classroomVerify;
      }
      classroomName = classroomVerify.data;
    }

    const { data: created, error: insertError } = await supabase
      .from("quizzes")
      .insert({
        teacher_id: teacherId,
        classroom_id: parsed.data.classroomId,
        title: parsed.data.title,
        description: parsed.data.description,
        category: parsed.data.category,
        is_published: false, // Newly created quizzes start in Draft state until questions are added
        shuffle_questions: parsed.data.shuffleQuestions,
        shuffle_options: parsed.data.shuffleOptions,
        default_time_limit_seconds: parsed.data.defaultTimeLimitSeconds,
        default_points: parsed.data.defaultPoints,
      })
      .select(
        "id, teacher_id, classroom_id, title, description, category, is_published, shuffle_questions, shuffle_options, default_time_limit_seconds, default_points, created_at, updated_at"
      )
      .single();

    if (insertError || !created) {
      return {
        success: false,
        error: {
          code: "QUIZ_CREATE_FAILED",
          message: insertError?.message ?? "Unable to create quiz.",
        },
      };
    }

    return {
      success: true,
      data: mapQuizSummaryRow(created, {
        classroomName,
        questionCount: 0,
        totalPoints: 0,
      }),
    };
  } catch (err) {
    const rawMsg =
      err instanceof Error ? err.message : "Failed to create quiz.";
    return {
      success: false,
      error: {
        code: "QUIZ_SERVICE_ERROR",
        message: rawMsg,
      },
    };
  }
}

/**
 * Updates a teacher-owned quiz's metadata, settings, and draft/published state.
 * If `isPublished` is true, verifies that the quiz contains at least 1 question.
 */
export async function updateQuiz(
  quizId: string,
  input: UpdateQuizInput,
  deps: QuizServiceDependencies = {}
): Promise<ServiceResult<QuizSummaryRecord>> {
  const idParsed = quizIdSchema.safeParse(quizId);
  if (!idParsed.success) {
    return {
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message: idParsed.error.issues[0]?.message ?? "Invalid quiz ID.",
      },
    };
  }

  if (
    input &&
    typeof input === "object" &&
    ("teacherId" in input || "teacher_id" in input || "id" in input)
  ) {
    return {
      success: false,
      error: {
        code: "FORBIDDEN_FIELD_MODIFICATION",
        message: "Security Violation: Quiz owner and ID cannot be modified.",
      },
    };
  }

  const parsed = updateQuizSchema.safeParse(input);
  if (!parsed.success) {
    const fieldErrors = parsed.error.flatten().fieldErrors;
    const firstError =
      Object.values(fieldErrors).flat()[0] ??
      "Invalid quiz update parameters.";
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
    if (!authResult.success) {
      return authResult;
    }
    const teacherId = authResult.data;

    const { data: existing, error: fetchError } = await supabase
      .from("quizzes")
      .select("id, teacher_id, is_published")
      .eq("id", idParsed.data)
      .maybeSingle();

    if (fetchError) {
      return {
        success: false,
        error: {
          code: "QUIZ_FETCH_FAILED",
          message: fetchError.message,
        },
      };
    }

    if (!existing) {
      return {
        success: false,
        error: {
          code: "QUIZ_NOT_FOUND",
          message: "Quiz not found.",
        },
      };
    }

    if (
      !verifyTeacherOwnership({
        authenticatedTeacherId: teacherId,
        resourceOwnerTeacherId: existing.teacher_id,
      })
    ) {
      return {
        success: false,
        error: {
          code: "FORBIDDEN_OWNERSHIP_MISMATCH",
          message:
            "Unauthorized: You cannot modify a quiz owned by another teacher.",
        },
      };
    }

    let classroomName: string | null = null;
    if (parsed.data.classroomId) {
      const classroomVerify = await verifyClassroomBelongsToTeacher(
        supabase,
        parsed.data.classroomId,
        teacherId
      );
      if (!classroomVerify.success) {
        return classroomVerify;
      }
      classroomName = classroomVerify.data;
    }

    const { data: questionsData } = await supabase
      .from("questions")
      .select("id, points")
      .eq("quiz_id", idParsed.data);

    const questionList = questionsData ?? [];
    const questionCount = questionList.length;
    const totalPoints = questionList.reduce(
      (sum, q) => sum + (q.points ?? 0),
      0
    );

    if (parsed.data.isPublished && questionCount === 0) {
      return {
        success: false,
        error: {
          code: "QUIZ_EMPTY_PUBLISH_FORBIDDEN",
          message:
            "Add at least one multiple-choice question before publishing this quiz.",
        },
      };
    }

    const { data: updated, error: updateError } = await supabase
      .from("quizzes")
      .update({
        title: parsed.data.title,
        description: parsed.data.description,
        category: parsed.data.category,
        classroom_id: parsed.data.classroomId,
        is_published: parsed.data.isPublished,
        shuffle_questions: parsed.data.shuffleQuestions,
        shuffle_options: parsed.data.shuffleOptions,
        default_time_limit_seconds: parsed.data.defaultTimeLimitSeconds,
        default_points: parsed.data.defaultPoints,
        updated_at: new Date().toISOString(),
      })
      .eq("id", idParsed.data)
      .eq("teacher_id", teacherId)
      .select(
        "id, teacher_id, classroom_id, title, description, category, is_published, shuffle_questions, shuffle_options, default_time_limit_seconds, default_points, created_at, updated_at"
      )
      .single();

    if (updateError || !updated) {
      return {
        success: false,
        error: {
          code: "QUIZ_UPDATE_FAILED",
          message: updateError?.message ?? "Unable to update quiz.",
        },
      };
    }

    return {
      success: true,
      data: mapQuizSummaryRow(updated, {
        classroomName,
        questionCount,
        totalPoints,
      }),
    };
  } catch (err) {
    const rawMsg =
      err instanceof Error ? err.message : "Failed to update quiz.";
    return {
      success: false,
      error: {
        code: "QUIZ_SERVICE_ERROR",
        message: rawMsg,
      },
    };
  }
}

/**
 * Toggles a quiz between Draft (`is_published = false`) and Published (`is_published = true`).
 * Prevents publishing a quiz that has 0 questions.
 */
export async function setQuizPublishStatus(
  quizId: string,
  isPublished: boolean,
  deps: QuizServiceDependencies = {}
): Promise<ServiceResult<QuizSummaryRecord>> {
  const idParsed = quizIdSchema.safeParse(quizId);
  if (!idParsed.success) {
    return {
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message: idParsed.error.issues[0]?.message ?? "Invalid quiz ID.",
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
    if (!authResult.success) {
      return authResult;
    }
    const teacherId = authResult.data;

    const { data: existing, error: fetchError } = await supabase
      .from("quizzes")
      .select("id, teacher_id, classroom_id")
      .eq("id", idParsed.data)
      .maybeSingle();

    if (fetchError || !existing) {
      return {
        success: false,
        error: {
          code: "QUIZ_NOT_FOUND",
          message: fetchError?.message ?? "Quiz not found.",
        },
      };
    }

    if (
      !verifyTeacherOwnership({
        authenticatedTeacherId: teacherId,
        resourceOwnerTeacherId: existing.teacher_id,
      })
    ) {
      return {
        success: false,
        error: {
          code: "FORBIDDEN_OWNERSHIP_MISMATCH",
          message:
            "Unauthorized: You cannot change the publication state of another teacher's quiz.",
        },
      };
    }

    const { data: questionsData } = await supabase
      .from("questions")
      .select("id, points")
      .eq("quiz_id", idParsed.data);

    const questionList = questionsData ?? [];
    if (isPublished && questionList.length === 0) {
      return {
        success: false,
        error: {
          code: "QUIZ_EMPTY_PUBLISH_FORBIDDEN",
          message:
            "Add at least one multiple-choice question before publishing this quiz.",
        },
      };
    }

    const { data: updated, error: updateError } = await supabase
      .from("quizzes")
      .update({
        is_published: Boolean(isPublished),
        updated_at: new Date().toISOString(),
      })
      .eq("id", idParsed.data)
      .eq("teacher_id", teacherId)
      .select(
        "id, teacher_id, classroom_id, title, description, category, is_published, shuffle_questions, shuffle_options, default_time_limit_seconds, default_points, created_at, updated_at"
      )
      .single();

    if (updateError || !updated) {
      return {
        success: false,
        error: {
          code: "QUIZ_UPDATE_FAILED",
          message:
            updateError?.message ?? "Unable to update quiz publish status.",
        },
      };
    }

    return {
      success: true,
      data: mapQuizSummaryRow(updated, {
        classroomName: null,
        questionCount: questionList.length,
        totalPoints: questionList.reduce(
          (sum, q) => sum + (q.points ?? 0),
          0
        ),
      }),
    };
  } catch (err) {
    const rawMsg =
      err instanceof Error ? err.message : "Failed to update quiz status.";
    return {
      success: false,
      error: {
        code: "QUIZ_SERVICE_ERROR",
        message: rawMsg,
      },
    };
  }
}

/**
 * Safely deletes a quiz owned by the authenticated teacher.
 */
export async function deleteQuiz(
  quizId: string,
  deps: QuizServiceDependencies = {}
): Promise<ServiceResult<{ readonly deletedQuizId: string }>> {
  const idParsed = quizIdSchema.safeParse(quizId);
  if (!idParsed.success) {
    return {
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message: idParsed.error.issues[0]?.message ?? "Invalid quiz ID.",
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
    if (!authResult.success) {
      return authResult;
    }
    const teacherId = authResult.data;

    const { data: existing, error: fetchError } = await supabase
      .from("quizzes")
      .select("id, teacher_id")
      .eq("id", idParsed.data)
      .maybeSingle();

    if (fetchError) {
      return {
        success: false,
        error: {
          code: "QUIZ_FETCH_FAILED",
          message: fetchError.message,
        },
      };
    }

    if (!existing) {
      return {
        success: false,
        error: {
          code: "QUIZ_NOT_FOUND",
          message: "Quiz not found.",
        },
      };
    }

    if (
      !verifyTeacherOwnership({
        authenticatedTeacherId: teacherId,
        resourceOwnerTeacherId: existing.teacher_id,
      })
    ) {
      return {
        success: false,
        error: {
          code: "FORBIDDEN_OWNERSHIP_MISMATCH",
          message:
            "Unauthorized: You cannot delete a quiz owned by another teacher.",
        },
      };
    }

    const { error: deleteError } = await supabase
      .from("quizzes")
      .delete()
      .eq("id", idParsed.data)
      .eq("teacher_id", teacherId);

    if (deleteError) {
      const isRestrictedByGameSession =
        deleteError.code === "23503" ||
        deleteError.message.toLowerCase().includes("game_sessions");

      return {
        success: false,
        error: {
          code: isRestrictedByGameSession
            ? "QUIZ_HAS_GAME_SESSIONS"
            : "QUIZ_DELETE_FAILED",
          message: isRestrictedByGameSession
            ? "This quiz cannot be deleted because it has recorded game sessions. Unpublish it instead."
            : deleteError.message,
        },
      };
    }

    return {
      success: true,
      data: {
        deletedQuizId: idParsed.data,
      },
    };
  } catch (err) {
    const rawMsg =
      err instanceof Error ? err.message : "Failed to delete quiz.";
    return {
      success: false,
      error: {
        code: "QUIZ_SERVICE_ERROR",
        message: rawMsg,
      },
    };
  }
}

/**
 * Adds a validated multiple-choice question to a teacher-owned quiz.
 * Verifies:
 * - Authenticated teacher owns the target quiz.
 * - Question has 2 to 6 options with distinct IDs and distinct texts.
 * - Exactly ONE option is marked as the correct answer (`correctOptionId`).
 * - Duration (`timeLimitSeconds`) and `points` are within allowed bounds.
 */
export async function addQuizQuestion(
  quizId: string,
  input: QuizQuestionInput,
  deps: QuizServiceDependencies = {}
): Promise<ServiceResult<QuizQuestionRecord>> {
  const idParsed = quizIdSchema.safeParse(quizId);
  if (!idParsed.success) {
    return {
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message: idParsed.error.issues[0]?.message ?? "Invalid quiz ID.",
      },
    };
  }

  const parsed = quizQuestionSchema.safeParse(input);
  if (!parsed.success) {
    const fieldErrors = parsed.error.flatten().fieldErrors;
    const firstError =
      Object.values(fieldErrors).flat()[0] ??
      parsed.error.issues[0]?.message ??
      "Invalid question parameters.";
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
    if (!authResult.success) {
      return authResult;
    }
    const teacherId = authResult.data;

    // Verify the authenticated teacher owns the parent quiz
    const { data: quiz, error: quizError } = await supabase
      .from("quizzes")
      .select("id, teacher_id")
      .eq("id", idParsed.data)
      .maybeSingle();

    if (quizError || !quiz) {
      return {
        success: false,
        error: {
          code: "QUIZ_NOT_FOUND",
          message: quizError?.message ?? "Quiz not found.",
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
          message:
            "Unauthorized: You cannot add questions to a quiz owned by another teacher.",
        },
      };
    }

    // Determine next `order_index` if not explicitly provided
    let nextOrderIndex = parsed.data.orderIndex;
    if (nextOrderIndex === undefined) {
      const { data: existingQuestions } = await supabase
        .from("questions")
        .select("order_index")
        .eq("quiz_id", idParsed.data)
        .order("order_index", { ascending: false })
        .limit(1);

      const highestOrder = existingQuestions?.[0]?.order_index;
      nextOrderIndex = typeof highestOrder === "number" ? highestOrder + 1 : 0;
    }

    const { data: createdQuestion, error: insertError } = await supabase
      .from("questions")
      .insert({
        quiz_id: idParsed.data,
        order_index: nextOrderIndex,
        question_type: parsed.data.questionType,
        question_text: parsed.data.questionText,
        media_url: parsed.data.mediaUrl,
        options: parsed.data.options,
        correct_option_id: parsed.data.correctOptionId,
        explanation: parsed.data.explanation,
        time_limit_seconds: parsed.data.timeLimitSeconds,
        points: parsed.data.points,
      })
      .select(
        "id, quiz_id, order_index, question_type, question_text, media_url, options, correct_option_id, explanation, time_limit_seconds, points, created_at, updated_at"
      )
      .single();

    if (insertError || !createdQuestion) {
      return {
        success: false,
        error: {
          code: "QUESTION_CREATE_FAILED",
          message: insertError?.message ?? "Unable to save question.",
        },
      };
    }

    // Touch quiz `updated_at` timestamp
    await supabase
      .from("quizzes")
      .update({ updated_at: new Date().toISOString() })
      .eq("id", idParsed.data)
      .eq("teacher_id", teacherId);

    return {
      success: true,
      data: mapQuestionRow(createdQuestion),
    };
  } catch (err) {
    const rawMsg =
      err instanceof Error ? err.message : "Failed to add question.";
    return {
      success: false,
      error: {
        code: "QUIZ_SERVICE_ERROR",
        message: rawMsg,
      },
    };
  }
}

/**
 * Bulk-imports and saves multiple MCQ questions from structured plain text
 * (`Q1... A... B... C... D... ANSWER: B EXPLANATION: ...`) into a teacher-owned quiz.
 */
export async function bulkAddQuizQuestions(
  quizId: string,
  params: {
    readonly rawText: string;
    readonly defaultTimeLimitSeconds?: number;
    readonly defaultPoints?: number;
  },
  deps: QuizServiceDependencies = {}
): Promise<ServiceResult<readonly QuizQuestionRecord[]>> {
  const idParsed = quizIdSchema.safeParse(quizId);
  if (!idParsed.success) {
    return {
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message: idParsed.error.issues[0]?.message ?? "Invalid quiz ID.",
      },
    };
  }

  const parsedBatch = parseBulkQuestionsText(params.rawText, {
    defaultTimeLimitSeconds: params.defaultTimeLimitSeconds,
    defaultPoints: params.defaultPoints,
  });

  if (!parsedBatch.success) {
    return {
      success: false,
      error: {
        code: parsedBatch.error.code,
        message: parsedBatch.error.message,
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
    if (!authResult.success) {
      return authResult;
    }
    const teacherId = authResult.data;

    const { data: quiz, error: quizError } = await supabase
      .from("quizzes")
      .select("id, teacher_id, default_time_limit_seconds, default_points")
      .eq("id", idParsed.data)
      .maybeSingle();

    if (quizError || !quiz) {
      return {
        success: false,
        error: {
          code: "QUIZ_NOT_FOUND",
          message: quizError?.message ?? "Quiz not found.",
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
          message:
            "Unauthorized: You cannot import questions into a quiz owned by another teacher.",
        },
      };
    }

    const { data: existingQuestions } = await supabase
      .from("questions")
      .select("order_index")
      .eq("quiz_id", idParsed.data)
      .order("order_index", { ascending: false })
      .limit(1);

    const highestOrder = existingQuestions?.[0]?.order_index;
    const startOrderIndex =
      typeof highestOrder === "number" ? highestOrder + 1 : 0;

    const insertRows: Database["public"]["Tables"]["questions"]["Insert"][] =
      parsedBatch.data.map((q, idx) => ({
        quiz_id: idParsed.data,
        order_index: startOrderIndex + idx,
        question_type: q.questionType,
        question_text: q.questionText,
        media_url: q.mediaUrl,
        options: q.options,
        correct_option_id: q.correctOptionId,
        explanation: q.explanation,
        time_limit_seconds: q.timeLimitSeconds,
        points: q.points,
      }));

    const { data: insertedRows, error: insertError } = await supabase
      .from("questions")
      .insert(insertRows)
      .select(
        "id, quiz_id, order_index, question_type, question_text, media_url, options, correct_option_id, explanation, time_limit_seconds, points, created_at, updated_at"
      );

    if (insertError || !insertedRows) {
      return {
        success: false,
        error: {
          code: "BULK_QUESTION_IMPORT_FAILED",
          message:
            insertError?.message ?? "Unable to save imported questions.",
        },
      };
    }

    await supabase
      .from("quizzes")
      .update({ updated_at: new Date().toISOString() })
      .eq("id", idParsed.data)
      .eq("teacher_id", teacherId);

    const sortedInserted = [...insertedRows]
      .sort((a, b) => a.order_index - b.order_index)
      .map(mapQuestionRow);

    return {
      success: true,
      data: sortedInserted,
    };
  } catch (err) {
    const rawMsg =
      err instanceof Error ? err.message : "Failed to bulk-import questions.";
    return {
      success: false,
      error: {
        code: "QUIZ_SERVICE_ERROR",
        message: rawMsg,
      },
    };
  }
}

/**
 * Updates an existing question inside a teacher-owned quiz.
 */
export async function updateQuizQuestion(
  quizId: string,
  questionId: string,
  input: QuizQuestionInput,
  deps: QuizServiceDependencies = {}
): Promise<ServiceResult<QuizQuestionRecord>> {
  const quizIdParsed = quizIdSchema.safeParse(quizId);
  const questionIdParsed = questionIdSchema.safeParse(questionId);

  if (!quizIdParsed.success || !questionIdParsed.success) {
    return {
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid quiz or question identifier.",
      },
    };
  }

  const parsed = quizQuestionSchema.safeParse(input);
  if (!parsed.success) {
    const fieldErrors = parsed.error.flatten().fieldErrors;
    const firstError =
      Object.values(fieldErrors).flat()[0] ??
      parsed.error.issues[0]?.message ??
      "Invalid question parameters.";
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
    if (!authResult.success) {
      return authResult;
    }
    const teacherId = authResult.data;

    const { data: quiz, error: quizError } = await supabase
      .from("quizzes")
      .select("id, teacher_id")
      .eq("id", quizIdParsed.data)
      .maybeSingle();

    if (quizError || !quiz) {
      return {
        success: false,
        error: {
          code: "QUIZ_NOT_FOUND",
          message: quizError?.message ?? "Quiz not found.",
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
          message:
            "Unauthorized: You cannot edit questions in a quiz owned by another teacher.",
        },
      };
    }

    const updatePayload: Database["public"]["Tables"]["questions"]["Update"] = {
      question_type: parsed.data.questionType,
      question_text: parsed.data.questionText,
      media_url: parsed.data.mediaUrl,
      options: parsed.data.options,
      correct_option_id: parsed.data.correctOptionId,
      explanation: parsed.data.explanation,
      time_limit_seconds: parsed.data.timeLimitSeconds,
      points: parsed.data.points,
      updated_at: new Date().toISOString(),
    };

    if (parsed.data.orderIndex !== undefined) {
      updatePayload.order_index = parsed.data.orderIndex;
    }

    const { data: updatedQuestion, error: updateError } = await supabase
      .from("questions")
      .update(updatePayload)
      .eq("id", questionIdParsed.data)
      .eq("quiz_id", quizIdParsed.data)
      .select(
        "id, quiz_id, order_index, question_type, question_text, media_url, options, correct_option_id, explanation, time_limit_seconds, points, created_at, updated_at"
      )
      .single();

    if (updateError || !updatedQuestion) {
      return {
        success: false,
        error: {
          code: "QUESTION_UPDATE_FAILED",
          message: updateError?.message ?? "Unable to update question.",
        },
      };
    }

    await supabase
      .from("quizzes")
      .update({ updated_at: new Date().toISOString() })
      .eq("id", quizIdParsed.data)
      .eq("teacher_id", teacherId);

    return {
      success: true,
      data: mapQuestionRow(updatedQuestion),
    };
  } catch (err) {
    const rawMsg =
      err instanceof Error ? err.message : "Failed to update question.";
    return {
      success: false,
      error: {
        code: "QUIZ_SERVICE_ERROR",
        message: rawMsg,
      },
    };
  }
}

/**
 * Deletes a question from a teacher-owned quiz.
 * If the quiz had `is_published = true` and now has 0 remaining questions,
 * automatically reverts the quiz to Draft (`is_published = false`).
 */
export async function deleteQuizQuestion(
  quizId: string,
  questionId: string,
  deps: QuizServiceDependencies = {}
): Promise<ServiceResult<{ readonly deletedQuestionId: string }>> {
  const quizIdParsed = quizIdSchema.safeParse(quizId);
  const questionIdParsed = questionIdSchema.safeParse(questionId);

  if (!quizIdParsed.success || !questionIdParsed.success) {
    return {
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid quiz or question identifier.",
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
    if (!authResult.success) {
      return authResult;
    }
    const teacherId = authResult.data;

    const { data: quiz, error: quizError } = await supabase
      .from("quizzes")
      .select("id, teacher_id")
      .eq("id", quizIdParsed.data)
      .maybeSingle();

    if (quizError || !quiz) {
      return {
        success: false,
        error: {
          code: "QUIZ_NOT_FOUND",
          message: quizError?.message ?? "Quiz not found.",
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
          message:
            "Unauthorized: You cannot delete questions from a quiz owned by another teacher.",
        },
      };
    }

    const { error: deleteError } = await supabase
      .from("questions")
      .delete()
      .eq("id", questionIdParsed.data)
      .eq("quiz_id", quizIdParsed.data);

    if (deleteError) {
      return {
        success: false,
        error: {
          code: "QUESTION_DELETE_FAILED",
          message: deleteError.message,
        },
      };
    }

    // Check remaining questions and re-index order_index cleanly
    const { data: remaining } = await supabase
      .from("questions")
      .select("id, order_index")
      .eq("quiz_id", quizIdParsed.data)
      .order("order_index", { ascending: true });

    const remainingList = remaining ?? [];
    for (let idx = 0; idx < remainingList.length; idx++) {
      const item = remainingList[idx];
      if (item && item.order_index !== idx) {
        await supabase
          .from("questions")
          .update({ order_index: idx })
          .eq("id", item.id)
          .eq("quiz_id", quizIdParsed.data);
      }
    }

    await supabase
      .from("quizzes")
      .update({
        ...(remainingList.length === 0 ? { is_published: false } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq("id", quizIdParsed.data)
      .eq("teacher_id", teacherId);

    return {
      success: true,
      data: {
        deletedQuestionId: questionIdParsed.data,
      },
    };
  } catch (err) {
    const rawMsg =
      err instanceof Error ? err.message : "Failed to delete question.";
    return {
      success: false,
      error: {
        code: "QUIZ_SERVICE_ERROR",
        message: rawMsg,
      },
    };
  }
}

/**
 * Generates a dual-mode Quiz Preview for the owning teacher:
 * 1. `teacherQuestions`: includes `correctOptionId` and `explanation` for answer key verification.
 * 2. `sanitizedStudentQuestions`: uses `sanitizeQuestionForStudent` to strip
 *    `correct_option_id` and `explanation`, simulating the exact payload students see.
 */
export async function getQuizPreviewForTeacher(
  quizId: string,
  deps: QuizServiceDependencies = {}
): Promise<ServiceResult<QuizPreviewRecord>> {
  const detailResult = await getTeacherQuizById(quizId, deps);
  if (!detailResult.success) {
    return detailResult;
  }

  const { questions, ...quizSummary } = detailResult.data;

  const sanitizedStudentQuestions = questions.map((q) =>
    sanitizeQuestionForStudent({
      id: q.id,
      quiz_id: q.quizId,
      order_index: q.orderIndex,
      question_type: q.questionType,
      question_text: q.questionText,
      media_url: q.mediaUrl,
      options: q.options as unknown as Database["public"]["Tables"]["questions"]["Row"]["options"],
      correct_option_id: q.correctOptionId,
      explanation: q.explanation,
      time_limit_seconds: q.timeLimitSeconds,
      points: q.points,
      created_at: q.createdAt,
      updated_at: q.updatedAt,
    })
  );

  return {
    success: true,
    data: {
      quiz: quizSummary,
      teacherQuestions: questions,
      sanitizedStudentQuestions,
    },
  };
}

