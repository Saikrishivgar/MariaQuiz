import { z } from "zod";

export const sessionIdSchema = z
  .string()
  .trim()
  .uuid("Invalid game session identifier.");

export const participantIdSchema = z
  .string()
  .trim()
  .uuid("Invalid participant identifier.");

const optionalClassroomUuid = z
  .string()
  .trim()
  .optional()
  .or(z.literal(""))
  .nullable()
  .transform((val) => (val && val.trim().length > 0 ? val.trim() : null))
  .refine(
    (val) =>
      val === null ||
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        val
      ),
    "Selected classroom ID is not a valid UUID."
  );

export const createGameSessionSchema = z
  .object({
    quizId: z.string().trim().uuid("Please select a valid published quiz."),
    classroomId: optionalClassroomUuid,
    sessionType: z
      .enum(["live_competition", "exam"])
      .optional()
      .default("live_competition"),
    mode: z.enum(["individual", "team"]).optional().default("individual"),
    questionTimeLimitOverrideSeconds: z.coerce
      .number()
      .int("Question timer override must be a whole number of seconds.")
      .min(5, "Question timer must be at least 5 seconds.")
      .max(600, "Question timer cannot exceed 600 seconds.")
      .optional()
      .nullable()
      .default(null),
    speedBonusEnabled: z.boolean().optional(),
    examDurationSeconds: z.coerce
      .number()
      .int("Exam duration must be a whole number of seconds.")
      .min(60, "Exam duration must be at least 60 seconds (1 minute).")
      .max(14400, "Exam duration cannot exceed 14,400 seconds (4 hours).")
      .optional()
      .default(1800),
    allowLateJoin: z.boolean().optional().default(true),
  })
  .strict();

export const submitLiveAnswerSchema = z
  .object({
    sessionId: sessionIdSchema,
    questionId: z.string().trim().uuid("Invalid question identifier."),
    selectedOptionId: z
      .string()
      .trim()
      .min(1, "Please select an answer option.")
      .max(64, "Invalid answer option identifier."),
    responseTimeMs: z.coerce
      .number()
      .int()
      .min(0, "Response time cannot be negative.")
      .max(600000, "Response time exceeds maximum question duration.")
      .default(0),
  })
  .strict();

export const saveExamDraftAnswerSchema = z
  .object({
    sessionId: sessionIdSchema,
    questionId: z.string().trim().uuid("Invalid question identifier."),
    selectedOptionId: z
      .string()
      .trim()
      .min(1, "Please select an answer option.")
      .max(64, "Invalid answer option identifier."),
  })
  .strict();

export const examAnswerItemSchema = z
  .object({
    questionId: z.string().trim().uuid("Invalid question identifier."),
    selectedOptionId: z
      .string()
      .trim()
      .min(1, "Please select an answer option.")
      .max(64, "Invalid answer option identifier."),
  })
  .strict();

export const submitExamSessionSchema = z
  .object({
    sessionId: sessionIdSchema,
    answers: z.array(examAnswerItemSchema).max(200).optional().default([]),
  })
  .strict();

export type CreateGameSessionInput = z.input<typeof createGameSessionSchema>;
export type ValidatedCreateGameSessionInput = z.output<
  typeof createGameSessionSchema
>;

export type SubmitLiveAnswerInput = z.input<typeof submitLiveAnswerSchema>;
export type SaveExamDraftAnswerInput = z.input<
  typeof saveExamDraftAnswerSchema
>;
export type SubmitExamSessionInput = z.input<typeof submitExamSessionSchema>;

