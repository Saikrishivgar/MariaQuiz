import { z } from "zod";

export const classroomIdSchema = z
  .string()
  .trim()
  .uuid("Invalid classroom identifier.");

export const classroomJoinCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(
    /^[A-Z0-9]{6,8}$/,
    "Classroom join code must be 6 to 8 uppercase letters or numbers."
  );

const optionalClassroomText = (maxLength: number, label: string) =>
  z
    .string()
    .trim()
    .max(maxLength, `${label} cannot exceed ${maxLength} characters.`)
    .optional()
    .or(z.literal(""))
    .nullable()
    .transform((val) => (val && val.trim().length > 0 ? val.trim() : null));

/**
 * Strict validation schema for creating a teacher-owned classroom.
 * Rejects unknown or immutable fields (`id`, `teacherId`, `teacher_id`, `createdAt`).
 */
export const createClassroomSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Classroom name must be at least 2 characters.")
      .max(120, "Classroom name cannot exceed 120 characters."),
    subject: optionalClassroomText(100, "Subject"),
    gradeLevel: optionalClassroomText(60, "Grade level"),
    description: optionalClassroomText(1000, "Description"),
    joinCode: z
      .string()
      .trim()
      .toUpperCase()
      .regex(
        /^[A-Z0-9]{6,8}$/,
        "Join code must be 6 to 8 uppercase alphanumeric characters."
      )
      .optional(),
  })
  .strict();

/**
 * Strict validation schema for updating a teacher-owned classroom.
 * Rejects any attempt to modify `id`, `teacherId`, `teacher_id`, or `createdAt`.
 */
export const updateClassroomSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Classroom name must be at least 2 characters.")
      .max(120, "Classroom name cannot exceed 120 characters."),
    subject: optionalClassroomText(100, "Subject"),
    gradeLevel: optionalClassroomText(60, "Grade level"),
    description: optionalClassroomText(1000, "Description"),
    isArchived: z.boolean().optional().default(false),
  })
  .strict();

export type CreateClassroomInput = z.input<typeof createClassroomSchema>;
export type ValidatedCreateClassroomInput = z.output<typeof createClassroomSchema>;

export type UpdateClassroomInput = z.input<typeof updateClassroomSchema>;
export type ValidatedUpdateClassroomInput = z.output<typeof updateClassroomSchema>;

