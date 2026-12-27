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
type LegacyCompatibleClassroomRow = Omit<ClassroomRow, "description"> & {
  readonly description?: string | null;
};
type QuizRow = Database["public"]["Tables"]["quizzes"]["Row"];

const CLASSROOM_SELECT_WITH_DESCRIPTION =
  "id, teacher_id, name, subject, grade_level, description, join_code, is_archived, created_at, updated_at";
const CLASSROOM_SELECT_LEGACY =
  "id, teacher_id, name, subject, grade_level, join_code, is_archived, created_at, updated_at";

function isMissingClassroomDescriptionColumnError(
  error: { readonly code?: string; readonly message?: string } | null | undefined
): boolean {
  if (!error) return false;
  const code = (error.code ?? "").toUpperCase();
  const message = (error.message ?? "").toLowerCase();
  if (!message.includes("description")) {
    return false;
  }
  return (
    code === "PGRST204" ||
    code === "42703" ||
    message.includes("schema cache") ||
    message.includes("does not exist") ||
    message.includes("could not find")
  );
}

function mapClassroomRow(
  row: LegacyCompatibleClassroomRow,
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

    let classrooms: LegacyCompatibleClassroomRow[] | null = null;
    let classroomsError: { readonly code?: string; readonly message: string } | null =
      null;

    const primaryRes = await supabase
      .from("classrooms")
      .select(CLASSROOM_SELECT_WITH_DESCRIPTION)
      .eq("teacher_id", teacherId)
      .order("updated_at", { ascending: false });

    classrooms = primaryRes.data as LegacyCompatibleClassroomRow[] | null;
    classroomsError = primaryRes.error;

    if (isMissingClassroomDescriptionColumnError(classroomsError)) {
      const legacyRes = await supabase
        .from("classrooms")
        .select(CLASSROOM_SELECT_LEGACY)
        .eq("teacher_id", teacherId)
        .order("updated_at", { ascending: false });
      classrooms = legacyRes.data as LegacyCompatibleClassroomRow[] | null;
      classroomsError = legacyRes.error;
    }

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

    let classroom: LegacyCompatibleClassroomRow | null = null;
    let classroomError: { readonly code?: string; readonly message: string } | null =
      null;

    const primaryRes = await supabase
      .from("classrooms")
      .select(CLASSROOM_SELECT_WITH_DESCRIPTION)
      .eq("id", idParsed.data)
      .maybeSingle();

    classroom = primaryRes.data as LegacyCompatibleClassroomRow | null;
    classroomError = primaryRes.error;

    if (isMissingClassroomDescriptionColumnError(classroomError)) {
      const legacyRes = await supabase
        .from("classrooms")
        .select(CLASSROOM_SELECT_LEGACY)
        .eq("id", idParsed.data)
        .maybeSingle();
      classroom = legacyRes.data as LegacyCompatibleClassroomRow | null;
      classroomError = legacyRes.error;
    }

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

    const baseInsertPayload = {
      teacher_id: teacherId,
      name: parsed.data.name,
      subject: parsed.data.subject,
      grade_level: parsed.data.gradeLevel,
      join_code: joinCode,
      is_archived: false,
    };

    let created: LegacyCompatibleClassroomRow | null = null;
    let insertError: { readonly code?: string; readonly message: string } | null =
      null;

    const primaryInsert = await supabase
      .from("classrooms")
      .insert({
        ...baseInsertPayload,
        description: parsed.data.description,
      })
      .select(CLASSROOM_SELECT_WITH_DESCRIPTION)
      .single();

    created = primaryInsert.data as LegacyCompatibleClassroomRow | null;
    insertError = primaryInsert.error;

    if (isMissingClassroomDescriptionColumnError(insertError)) {
      const legacyInsert = await supabase
        .from("classrooms")
        .insert(baseInsertPayload)
        .select(CLASSROOM_SELECT_LEGACY)
        .single();
      created = legacyInsert.data as LegacyCompatibleClassroomRow | null;
      insertError = legacyInsert.error;
    }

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

    const baseUpdatePayload = {
      name: parsed.data.name,
      subject: parsed.data.subject,
      grade_level: parsed.data.gradeLevel,
      is_archived: parsed.data.isArchived,
      updated_at: new Date().toISOString(),
    };

    let updated: LegacyCompatibleClassroomRow | null = null;
    let updateError: { readonly code?: string; readonly message: string } | null =
      null;

    const primaryUpdate = await supabase
      .from("classrooms")
      .update({
        ...baseUpdatePayload,
        description: parsed.data.description,
      })
      .eq("id", idParsed.data)
      .eq("teacher_id", teacherId)
      .select(CLASSROOM_SELECT_WITH_DESCRIPTION)
      .single();

    updated = primaryUpdate.data as LegacyCompatibleClassroomRow | null;
    updateError = primaryUpdate.error;

    if (isMissingClassroomDescriptionColumnError(updateError)) {
      const legacyUpdate = await supabase
        .from("classrooms")
        .update(baseUpdatePayload)
        .eq("id", idParsed.data)
        .eq("teacher_id", teacherId)
        .select(CLASSROOM_SELECT_LEGACY)
        .single();
      updated = legacyUpdate.data as LegacyCompatibleClassroomRow | null;
      updateError = legacyUpdate.error;
    }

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

