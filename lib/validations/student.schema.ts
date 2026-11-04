import { z } from "zod";

export const gamePinSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, "Game PIN must be an exact 6-digit number.");

export const studentNicknameSchema = z
  .string()
  .transform((val) => val.trim().replace(/\s+/g, " "))
  .pipe(
    z
      .string()
      .min(2, "Nickname must be at least 2 characters.")
      .max(24, "Nickname cannot exceed 24 characters.")
      .refine(
        (val) => !/[<>[\]{}\\]/.test(val),
        "Nickname contains disallowed characters."
      )
  );

export const studentJoinSessionSchema = z.object({
  gamePin: gamePinSchema,
  nickname: studentNicknameSchema,
});

export const studentSessionCookieSchema = z.object({
  participantId: z.string().uuid("Invalid participant ID."),
  sessionId: z.string().uuid("Invalid game session ID."),
  gamePin: gamePinSchema,
  nickname: studentNicknameSchema,
  rawToken: z
    .string()
    .regex(/^[a-f0-9]{64}$/i, "Invalid participant session token."),
  role: z.literal("student"),
  joinedAt: z.string().min(1),
});

export type StudentJoinSessionInput = z.input<typeof studentJoinSessionSchema>;
export type StudentSessionCookiePayload = z.infer<
  typeof studentSessionCookieSchema
>;

