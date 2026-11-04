import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

import { isSupabaseConfigured } from "@/lib/supabase/env";
import { verifyTeacherOwnership } from "@/lib/supabase/game-security";
import { createClient } from "@/lib/supabase/server";
import {
  classroomIdSchema,
  createClassroomSchema,
  updateClassroomSchema,
  type CreateClassroomInput,
  type UpdateClassroomInput,
} from "@/lib/validations/classroom.schema";
import type {
  ClassroomDetailRecord,
  ClassroomRecord,
  Database,
  QuizSummaryRecord,
  ServiceResult,
} from "@/types";

if (typeof window !== "undefined") {
  throw new Error(
    "Security Violation: lib/services/classroom.service.ts must only be executed on the server."
  );
}

export interface ClassroomServiceDependencies {
  readonly getSupabaseClient?: () => Promise<SupabaseClient<Database>>;
  readonly isConfigured?: () => boolean;
}

const JOIN_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/**
 * Generates an unambiguous 6-character uppercase alphanumeric classroom join code
 * matching the PostgreSQL constraint `^[A-Z0-9]{6,8}$`.
 */
export function generateClassroomJoinCode(length = 6): string {
  const safeLength = Math.min(Math.max(length, 6), 8);
  const bytes = crypto.randomBytes(safeLength);
  let code = "";
  for (let i = 0; i < safeLength; i++) {
    const idx = (bytes[i] ?? 0) % JOIN_CODE_ALPHABET.length;
    code += JOIN_CODE_ALPHABET[idx];
  }
  return code;
}

type ClassroomRow = Database["public"]["Tables"]["classrooms"]["Row"];
type QuizRow = Database["public"]["Tables"]["quizzes"]["Row"];

function mapClassroomRow(
  row: ClassroomRow,
  quizCount = 0
): ClassroomRecord {
  return {
    id: row.id,
    teacherId: row.teacher_id,
    name: row.name,
    subject: row.subject ?? null,
    gradeLevel: row.grade_level ?? null,
    description: row.description ?? null,
    joinCode: row.join_code,
    isArchived: Boolean(row.is_archived),
    quizCount,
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
        message: "You must be signed in as a teacher to manage classrooms.",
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
 * Lists all classrooms belonging to the currently authenticated teacher,
 * enriched with the count of quizzes assigned to each classroom.
 */
export async function listTeacherClassrooms(
  deps: ClassroomServiceDependencies = {}
): Promise<ServiceResult<readonly ClassroomRecord[]>> {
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

    const { data: classrooms, error: classroomsError } = await supabase
      .from("classrooms")
      .select(
        "id, teacher_id, name, subject, grade_level, description, join_code, is_archived, created_at, updated_at"
      )
      .eq("teacher_id", teacherId)
      .order("updated_at", { ascending: false });

    if (classroomsError) {
      return {
        success: false,
        error: {
          code: "CLASSROOMS_FETCH_FAILED",
          message: classroomsError.message,
        },
      };
    }

    const safeClassrooms = (classrooms ?? []).filter((row) =>
      verifyTeacherOwnership({
        authenticatedTeacherId: teacherId,
        resourceOwnerTeacherId: row.teacher_id,
      })
    );

    const { data: quizzes } = await supabase
      .from("quizzes")
      .select("id, classroom_id, teacher_id")
      .eq("teacher_id", teacherId);

    const quizCountByClassroom = new Map<string, number>();
    for (const q of quizzes ?? []) {
      if (q.classroom_id && q.teacher_id === teacherId) {
        quizCountByClassroom.set(
          q.classroom_id,
          (quizCountByClassroom.get(q.classroom_id) ?? 0) + 1
        );
      }
    }

    return {
      success: true,
      data: safeClassrooms.map((row) =>
        mapClassroomRow(row, quizCountByClassroom.get(row.id) ?? 0)
      ),
    };
  } catch (err) {
    const rawMsg =
      err instanceof Error ? err.message : "Failed to load classrooms.";
    return {
      success: false,
      error: {
        code: "CLASSROOM_SERVICE_ERROR",
        message: rawMsg,
      },
    };
  }
}

/**
 * Retrieves a single classroom owned by the authenticated teacher, including
 * its assigned quizzes. Prevents cross-teacher access.
 */
export async function getTeacherClassroomById(
  classroomId: string,
  deps: ClassroomServiceDependencies = {}
): Promise<ServiceResult<ClassroomDetailRecord>> {
  const idParsed = classroomIdSchema.safeParse(classroomId);
  if (!idParsed.success) {
    return {
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message: idParsed.error.issues[0]?.message ?? "Invalid classroom ID.",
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

    const { data: classroom, error: classroomError } = await supabase
      .from("classrooms")
      .select(
        "id, teacher_id, name, subject, grade_level, description, join_code, is_archived, created_at, updated_at"
      )
      .eq("id", idParsed.data)
      .maybeSingle();

    if (classroomError) {
      return {
        success: false,
        error: {
          code: "CLASSROOM_FETCH_FAILED",
          message: classroomError.message,
        },
      };
    }

    if (!classroom) {
      return {
        success: false,
        error: {
          code: "CLASSROOM_NOT_FOUND",
          message: "Classroom not found or you do not have permission to view it.",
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
          message: "Unauthorized: You do not have access to another teacher's classroom.",
        },
      };
    }

    const { data: quizzesData } = await supabase
      .from("quizzes")
      .select(
        "id, teacher_id, classroom_id, title, description, category, is_published, shuffle_questions, shuffle_options, default_time_limit_seconds, default_points, created_at, updated_at"
      )
      .eq("classroom_id", classroom.id)
      .eq("teacher_id", teacherId)
      .order("updated_at", { ascending: false });

    const quizRows = (quizzesData ?? []) as QuizRow[];
    const quizIds = quizRows.map((q) => q.id);

    const questionMetaByQuiz = new Map<
      string,
      { count: number; totalPoints: number }
    >();

    if (quizIds.length > 0) {
      const { data: questionsData } = await supabase
        .from("questions")
        .select("id, quiz_id, points")
        .in("quiz_id", quizIds);

      for (const qRow of questionsData ?? []) {
        const prev = questionMetaByQuiz.get(qRow.quiz_id) ?? {
          count: 0,
          totalPoints: 0,
        };
        questionMetaByQuiz.set(qRow.quiz_id, {
          count: prev.count + 1,
          totalPoints: prev.totalPoints + (qRow.points ?? 0),
        });
      }
    }

    const quizzes: QuizSummaryRecord[] = quizRows.map((q) => {
      const meta = questionMetaByQuiz.get(q.id) ?? {
        count: 0,
        totalPoints: 0,
      };
      return {
        id: q.id,
        teacherId: q.teacher_id,
        classroomId: q.classroom_id,
        classroomName: classroom.name,
        title: q.title,
        description: q.description ?? null,
        category: q.category ?? null,
        isPublished: Boolean(q.is_published),
        shuffleQuestions: Boolean(q.shuffle_questions),
        shuffleOptions: Boolean(q.shuffle_options),
        defaultTimeLimitSeconds: q.default_time_limit_seconds,
        defaultPoints: q.default_points,
        questionCount: meta.count,
        totalPoints: meta.totalPoints,
        createdAt: q.created_at,
        updatedAt: q.updated_at,
      };
    });

    return {
      success: true,
      data: {
        ...mapClassroomRow(classroom, quizzes.length),
        quizzes,
      },
    };
  } catch (err) {
    const rawMsg =
      err instanceof Error ? err.message : "Failed to load classroom details.";
    return {
      success: false,
      error: {
        code: "CLASSROOM_SERVICE_ERROR",
        message: rawMsg,
      },
    };
  }
}

/**
 * Creates a new classroom owned by the authenticated teacher.
 * Enforces server-side teacher identity (`teacher_id = auth.uid()`).
 */
export async function createClassroom(
  input: CreateClassroomInput,
  deps: ClassroomServiceDependencies = {}
): Promise<ServiceResult<ClassroomRecord>> {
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
          "Security Violation: Classroom owner and ID are assigned exclusively by the server.",
      },
    };
  }

  const parsed = createClassroomSchema.safeParse(input);
  if (!parsed.success) {
    const fieldErrors = parsed.error.flatten().fieldErrors;
    const firstError =
      Object.values(fieldErrors).flat()[0] ??
      "Invalid classroom details provided.";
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

    const joinCode = parsed.data.joinCode ?? generateClassroomJoinCode(6);

    const { data: created, error: insertError } = await supabase
      .from("classrooms")
      .insert({
        teacher_id: teacherId,
        name: parsed.data.name,
        subject: parsed.data.subject,
        grade_level: parsed.data.gradeLevel,
        description: parsed.data.description,
        join_code: joinCode,
        is_archived: false,
      })
      .select(
        "id, teacher_id, name, subject, grade_level, description, join_code, is_archived, created_at, updated_at"
      )
      .single();

    if (insertError || !created) {
      const isDuplicateCode =
        insertError?.code === "23505" ||
        insertError?.message.toLowerCase().includes("join_code");

      return {
        success: false,
        error: {
          code: isDuplicateCode
            ? "DUPLICATE_JOIN_CODE"
            : "CLASSROOM_CREATE_FAILED",
          message: isDuplicateCode
            ? "That classroom join code is already in use. Please try again."
            : (insertError?.message ?? "Unable to create classroom."),
        },
      };
    }

    return {
      success: true,
      data: mapClassroomRow(created, 0),
    };
  } catch (err) {
    const rawMsg =
      err instanceof Error ? err.message : "Failed to create classroom.";
    return {
      success: false,
      error: {
        code: "CLASSROOM_SERVICE_ERROR",
        message: rawMsg,
      },
    };
  }
}

/**
 * Updates an existing classroom's details after verifying that the authenticated
 * teacher owns the classroom.
 */
export async function updateClassroom(
  classroomId: string,
  input: UpdateClassroomInput,
  deps: ClassroomServiceDependencies = {}
): Promise<ServiceResult<ClassroomRecord>> {
  const idParsed = classroomIdSchema.safeParse(classroomId);
  if (!idParsed.success) {
    return {
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message: idParsed.error.issues[0]?.message ?? "Invalid classroom ID.",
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
        message:
          "Security Violation: Classroom owner and ID cannot be modified.",
      },
    };
  }

  const parsed = updateClassroomSchema.safeParse(input);
  if (!parsed.success) {
    const fieldErrors = parsed.error.flatten().fieldErrors;
    const firstError =
      Object.values(fieldErrors).flat()[0] ??
      "Invalid classroom update parameters.";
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

    // Fetch existing record to explicitly verify teacher ownership before mutating
    const { data: existing, error: fetchError } = await supabase
      .from("classrooms")
      .select("id, teacher_id")
      .eq("id", idParsed.data)
      .maybeSingle();

    if (fetchError) {
      return {
        success: false,
        error: {
          code: "CLASSROOM_FETCH_FAILED",
          message: fetchError.message,
        },
      };
    }

    if (!existing) {
      return {
        success: false,
        error: {
          code: "CLASSROOM_NOT_FOUND",
          message: "Classroom not found.",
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
            "Unauthorized: You cannot modify a classroom owned by another teacher.",
        },
      };
    }

    const { data: updated, error: updateError } = await supabase
      .from("classrooms")
      .update({
        name: parsed.data.name,
        subject: parsed.data.subject,
        grade_level: parsed.data.gradeLevel,
        description: parsed.data.description,
        is_archived: parsed.data.isArchived,
        updated_at: new Date().toISOString(),
      })
      .eq("id", idParsed.data)
      .eq("teacher_id", teacherId)
      .select(
        "id, teacher_id, name, subject, grade_level, description, join_code, is_archived, created_at, updated_at"
      )
      .single();

    if (updateError || !updated) {
      return {
        success: false,
        error: {
          code: "CLASSROOM_UPDATE_FAILED",
          message: updateError?.message ?? "Unable to update classroom.",
        },
      };
    }

    return {
      success: true,
      data: mapClassroomRow(updated, 0),
    };
  } catch (err) {
    const rawMsg =
      err instanceof Error ? err.message : "Failed to update classroom.";
    return {
      success: false,
      error: {
        code: "CLASSROOM_SERVICE_ERROR",
        message: rawMsg,
      },
    };
  }
}

/**
 * Safely deletes a classroom owned by the authenticated teacher.
 * Associated quizzes remain intact with `classroom_id = null` (`ON DELETE SET NULL`).
 */
export async function deleteClassroom(
  classroomId: string,
  deps: ClassroomServiceDependencies = {}
): Promise<ServiceResult<{ readonly deletedClassroomId: string }>> {
  const idParsed = classroomIdSchema.safeParse(classroomId);
  if (!idParsed.success) {
    return {
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message: idParsed.error.issues[0]?.message ?? "Invalid classroom ID.",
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
      .from("classrooms")
      .select("id, teacher_id")
      .eq("id", idParsed.data)
      .maybeSingle();

    if (fetchError) {
      return {
        success: false,
        error: {
          code: "CLASSROOM_FETCH_FAILED",
          message: fetchError.message,
        },
      };
    }

    if (!existing) {
      return {
        success: false,
        error: {
          code: "CLASSROOM_NOT_FOUND",
          message: "Classroom not found.",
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
            "Unauthorized: You cannot delete a classroom owned by another teacher.",
        },
      };
    }

    const { error: deleteError } = await supabase
      .from("classrooms")
      .delete()
      .eq("id", idParsed.data)
      .eq("teacher_id", teacherId);

    if (deleteError) {
      return {
        success: false,
        error: {
          code: "CLASSROOM_DELETE_FAILED",
          message: deleteError.message,
        },
      };
    }

    return {
      success: true,
      data: {
        deletedClassroomId: idParsed.data,
      },
    };
  } catch (err) {
    const rawMsg =
      err instanceof Error ? err.message : "Failed to delete classroom.";
    return {
      success: false,
      error: {
        code: "CLASSROOM_SERVICE_ERROR",
        message: rawMsg,
      },
    };
  }
}

