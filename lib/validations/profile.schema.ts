import { z } from "zod";

/**
 * Strict profile update schema for authenticated teachers.
 * Uses `.strict()` so attempts to inject `role`, `id`, `email`, or `created_at`
 * are immediately rejected at the validation boundary.
 */
export const updateTeacherProfileSchema = z
  .object({
    fullName: z
      .string()
      .trim()
      .min(2, "Full name must be at least 2 characters.")
      .max(100, "Full name cannot exceed 100 characters."),
    institution: z
      .string()
      .trim()
      .max(120, "Institution name cannot exceed 120 characters.")
      .nullable()
      .optional()
      .transform((val) => (val && val.length > 0 ? val : null)),
    avatarUrl: z
      .union([
        z
          .string()
          .trim()
          .url("Avatar URL must be a valid URL.")
          .refine(
            (url) => url.startsWith("https://"),
            "Avatar URL must use HTTPS."
          ),
        z.literal(""),
        z.null(),
        z.undefined(),
      ])
      .transform((val) => (val && val.length > 0 ? val : null)),
  })
  .strict();

export type UpdateTeacherProfileInput = z.input<
  typeof updateTeacherProfileSchema
>;
export type ValidatedTeacherProfileUpdate = z.output<
  typeof updateTeacherProfileSchema
>;

