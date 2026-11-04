import { z } from "zod";

export const quizIdSchema = z.string().trim().uuid("Invalid quiz identifier.");

export const questionIdSchema = z
  .string()
  .trim()
  .uuid("Invalid question identifier.");

const optionalTrimmedText = (maxLength: number, label: string) =>
  z
    .string()
    .trim()
    .max(maxLength, `${label} cannot exceed ${maxLength} characters.`)
    .optional()
    .or(z.literal(""))
    .nullable()
    .transform((val) => (val && val.trim().length > 0 ? val.trim() : null));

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

export const questionOptionSchema = z
  .object({
    id: z
      .string()
      .trim()
      .min(1, "Option ID is required.")
      .max(64, "Option ID cannot exceed 64 characters."),
    text: z
      .string()
      .trim()
      .min(1, "Answer option text cannot be empty.")
      .max(300, "Answer option text cannot exceed 300 characters."),
  })
  .strict();

/**
 * Strict validation schema for creating or updating a quiz question.
 * Enforces:
 * 1. 2 to 6 answer options per question.
 * 2. Unique option IDs and unique option texts.
 * 3. Exactly ONE correct answer matching an option in `options`.
 * 4. Valid duration (`timeLimitSeconds` 5..600) and `points` (0..10000).
 */
export const quizQuestionSchema = z
  .object({
    questionType: z
      .enum(["multiple_choice", "true_false"])
      .optional()
      .default("multiple_choice"),
    questionText: z
      .string()
      .trim()
      .min(3, "Question text must be at least 3 characters.")
      .max(1000, "Question text cannot exceed 1000 characters."),
    mediaUrl: z
      .string()
      .trim()
      .url("Media URL must be a valid HTTP or HTTPS URL.")
      .refine(
        (val) => val.startsWith("https://") || val.startsWith("http://"),
        "Media URL must start with http:// or https://."
      )
      .optional()
      .or(z.literal(""))
      .nullable()
      .transform((val) => (val && val.trim().length > 0 ? val.trim() : null)),
    options: z
      .array(questionOptionSchema)
      .min(2, "Each question must include at least 2 answer options.")
      .max(6, "Each question can include at most 6 answer options."),
    correctOptionId: z
      .string()
      .trim()
      .min(1, "You must select exactly one correct answer option."),
    explanation: optionalTrimmedText(1000, "Answer explanation"),
    timeLimitSeconds: z.coerce
      .number()
      .int("Question duration must be a whole number of seconds.")
      .min(5, "Question duration must be at least 5 seconds.")
      .max(600, "Question duration cannot exceed 600 seconds (10 minutes).")
      .default(30),
    points: z.coerce
      .number()
      .int("Question points must be a whole number.")
      .min(0, "Question points cannot be negative.")
      .max(10000, "Question points cannot exceed 10,000.")
      .default(1000),
    orderIndex: z.coerce
      .number()
      .int("Order index must be an integer.")
      .min(0, "Order index cannot be negative.")
      .optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    const seenOptionIds = new Set<string>();
    const seenOptionTexts = new Set<string>();
    let matchingCorrectCount = 0;

    for (let i = 0; i < data.options.length; i++) {
      const opt = data.options[i];
      if (!opt) continue;

      if (seenOptionIds.has(opt.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["options", i, "id"],
          message: `Duplicate option ID "${opt.id}" is not allowed.`,
        });
      }
      seenOptionIds.add(opt.id);

      const normalizedText = opt.text.trim().toLowerCase();
      if (seenOptionTexts.has(normalizedText)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["options", i, "text"],
          message: "Answer options must have distinct text values.",
        });
      }
      seenOptionTexts.add(normalizedText);

      if (opt.id === data.correctOptionId) {
        matchingCorrectCount += 1;
      }
    }

    if (data.questionType === "true_false" && data.options.length !== 2) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["options"],
        message: "True / False questions must have exactly 2 options.",
      });
    }

    if (matchingCorrectCount !== 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["correctOptionId"],
        message:
          "Exactly one option in the question must be designated as the correct answer.",
      });
    }
  });

/**
 * Strict validation schema for creating a teacher-owned quiz.
 */
export const createQuizSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(2, "Quiz title must be at least 2 characters.")
      .max(200, "Quiz title cannot exceed 200 characters."),
    description: optionalTrimmedText(1500, "Description"),
    category: optionalTrimmedText(100, "Category"),
    classroomId: optionalClassroomUuid,
    isPublished: z.boolean().optional().default(false),
    shuffleQuestions: z.boolean().optional().default(false),
    shuffleOptions: z.boolean().optional().default(false),
    defaultTimeLimitSeconds: z.coerce
      .number()
      .int("Default duration must be a whole number of seconds.")
      .min(5, "Default duration must be at least 5 seconds.")
      .max(600, "Default duration cannot exceed 600 seconds.")
      .optional()
      .default(30),
    defaultPoints: z.coerce
      .number()
      .int("Default points must be a whole number.")
      .min(100, "Default points must be at least 100.")
      .max(10000, "Default points cannot exceed 10,000.")
      .optional()
      .default(1000),
  })
  .strict();

/**
 * Strict validation schema for updating a teacher-owned quiz.
 */
export const updateQuizSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(2, "Quiz title must be at least 2 characters.")
      .max(200, "Quiz title cannot exceed 200 characters."),
    description: optionalTrimmedText(1500, "Description"),
    category: optionalTrimmedText(100, "Category"),
    classroomId: optionalClassroomUuid,
    isPublished: z.boolean().optional().default(false),
    shuffleQuestions: z.boolean().optional().default(false),
    shuffleOptions: z.boolean().optional().default(false),
    defaultTimeLimitSeconds: z.coerce
      .number()
      .int("Default duration must be a whole number of seconds.")
      .min(5, "Default duration must be at least 5 seconds.")
      .max(600, "Default duration cannot exceed 600 seconds.")
      .optional()
      .default(30),
    defaultPoints: z.coerce
      .number()
      .int("Default points must be a whole number.")
      .min(100, "Default points must be at least 100.")
      .max(10000, "Default points cannot exceed 10,000.")
      .optional()
      .default(1000),
  })
  .strict();

export type QuestionOptionInput = z.input<typeof questionOptionSchema>;
export type QuizQuestionInput = z.input<typeof quizQuestionSchema>;
export type ValidatedQuizQuestionInput = z.output<typeof quizQuestionSchema>;

export type CreateQuizInput = z.input<typeof createQuizSchema>;
export type ValidatedCreateQuizInput = z.output<typeof createQuizSchema>;

export type UpdateQuizInput = z.input<typeof updateQuizSchema>;
export type ValidatedUpdateQuizInput = z.output<typeof updateQuizSchema>;

export interface BulkQuestionParseSuccess {
  readonly success: true;
  readonly data: readonly ValidatedQuizQuestionInput[];
}

export interface BulkQuestionParseFailure {
  readonly success: false;
  readonly error: {
    readonly code: "BULK_PARSE_ERROR";
    readonly message: string;
    readonly questionNumber?: number;
  };
}

export type BulkQuestionParseResult =
  | BulkQuestionParseSuccess
  | BulkQuestionParseFailure;

/**
 * Parses structured plain-text multiple-choice questions in the format:
 *
 * Q1. What is the time complexity of binary search?
 * A. O(n)
 * B. O(log n)
 * C. O(n²)
 * D. O(1)
 * ANSWER: B
 * EXPLANATION: Binary search repeatedly divides the search space in half.
 */
export function parseBulkQuestionsText(
  rawText: string,
  defaults: {
    readonly defaultTimeLimitSeconds?: number;
    readonly defaultPoints?: number;
  } = {}
): BulkQuestionParseResult {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return {
      success: false,
      error: {
        code: "BULK_PARSE_ERROR",
        message: "Please paste at least one question to import.",
      },
    };
  }

  const defaultTime = defaults.defaultTimeLimitSeconds ?? 30;
  const defaultPts = defaults.defaultPoints ?? 1000;

  const normalizedLines = trimmed.replace(/\r\n/g, "\n").split("\n");

  // Group lines into question blocks starting at `Q1.`, `1.`, `Question 1:`, or separated by blank lines
  const blocks: string[][] = [];
  let currentBlock: string[] = [];

  const questionStartRegex =
    /^(?:Q(?:uestion)?\s*\d+\s*[.):-]?|\d+\s*[.):])\s+.+/i;

  for (const rawLine of normalizedLines) {
    const line = rawLine.trim();
    if (!line) {
      if (currentBlock.length > 0) {
        blocks.push(currentBlock);
        currentBlock = [];
      }
      continue;
    }

    if (questionStartRegex.test(line) && currentBlock.length > 0) {
      blocks.push(currentBlock);
      currentBlock = [line];
    } else {
      currentBlock.push(line);
    }
  }

  if (currentBlock.length > 0) {
    blocks.push(currentBlock);
  }

  if (blocks.length === 0) {
    return {
      success: false,
      error: {
        code: "BULK_PARSE_ERROR",
        message: "No valid question blocks were found in the pasted text.",
      },
    };
  }

  if (blocks.length > 50) {
    return {
      success: false,
      error: {
        code: "BULK_PARSE_ERROR",
        message: "You can bulk-import at most 50 questions at a time.",
      },
    };
  }

  const parsedQuestions: ValidatedQuizQuestionInput[] = [];

  for (let bIdx = 0; bIdx < blocks.length; bIdx++) {
    const block = blocks[bIdx] ?? [];
    const questionNum = bIdx + 1;

    let questionText = "";
    const optionsByLetter = new Map<string, { id: string; text: string }>();
    let answerLetter = "";
    let explanation: string | null = null;
    let timeLimitSeconds = defaultTime;
    let points = defaultPts;

    for (let lIdx = 0; lIdx < block.length; lIdx++) {
      const line = block[lIdx] ?? "";

      // Check for ANSWER line (`ANSWER: B` or `CORRECT: B`)
      const answerMatch = /^(?:ANSWER|CORRECT(?:\s+ANSWER)?)\s*[:=-]\s*([A-Fa-f])\b/i.exec(
        line
      );
      if (answerMatch?.[1]) {
        answerLetter = answerMatch[1].toUpperCase();
        continue;
      }

      // Check for EXPLANATION line (`EXPLANATION: ...`)
      const explanationMatch = /^EXPLANATION\s*[:=-]\s*(.+)$/i.exec(line);
      if (explanationMatch?.[1]) {
        explanation = explanationMatch[1].trim();
        continue;
      }

      // Check for optional DURATION / TIME line (`DURATION: 45` or `TIME: 45s`)
      const durationMatch = /^(?:DURATION|TIME)\s*[:=-]\s*(\d+)\s*s?$/i.exec(
        line
      );
      if (durationMatch?.[1]) {
        timeLimitSeconds = Number(durationMatch[1]);
        continue;
      }

      // Check for optional POINTS line (`POINTS: 1500`)
      const pointsMatch = /^POINTS\s*[:=-]\s*(\d+)$/i.exec(line);
      if (pointsMatch?.[1]) {
        points = Number(pointsMatch[1]);
        continue;
      }

      // Check for Option line (`A. O(n)`, `B) O(log n)`, `C: O(n^2)`)
      const optionMatch = /^([A-Fa-f])\s*[.):-]\s*(.+)$/.exec(line);
      if (optionMatch?.[1] && optionMatch[2]) {
        const letter = optionMatch[1].toUpperCase();
        const optId = `opt-${letter.toLowerCase()}`;
        optionsByLetter.set(letter, {
          id: optId,
          text: optionMatch[2].trim(),
        });
        continue;
      }

      // Otherwise treat as part of the question prompt (if options haven't started yet)
      if (optionsByLetter.size === 0) {
        const cleanedPrompt = line
          .replace(/^(?:Q(?:uestion)?\s*\d+\s*[.):-]?|\d+\s*[.):])\s*/i, "")
          .trim();
        questionText = questionText
          ? `${questionText} ${cleanedPrompt}`
          : cleanedPrompt;
      }
    }

    if (!questionText) {
      return {
        success: false,
        error: {
          code: "BULK_PARSE_ERROR",
          questionNumber: questionNum,
          message: `Question ${questionNum}: Missing question prompt text.`,
        },
      };
    }

    const options = Array.from(optionsByLetter.values());
    if (options.length < 2) {
      return {
        success: false,
        error: {
          code: "BULK_PARSE_ERROR",
          questionNumber: questionNum,
          message: `Question ${questionNum} ("${questionText.slice(0, 40)}..."): Must include at least 2 answer options (e.g., A. ... B. ...).`,
        },
      };
    }

    if (!answerLetter) {
      return {
        success: false,
        error: {
          code: "BULK_PARSE_ERROR",
          questionNumber: questionNum,
          message: `Question ${questionNum} ("${questionText.slice(0, 40)}..."): Missing "ANSWER: <Letter>" line.`,
        },
      };
    }

    const matchedOption = optionsByLetter.get(answerLetter);
    if (!matchedOption) {
      const availableLetters = Array.from(optionsByLetter.keys()).join(", ");
      return {
        success: false,
        error: {
          code: "BULK_PARSE_ERROR",
          questionNumber: questionNum,
          message: `Question ${questionNum}: ANSWER "${answerLetter}" does not match any provided option (${availableLetters}).`,
        },
      };
    }

    const candidate: QuizQuestionInput = {
      questionType: "multiple_choice",
      questionText,
      options,
      correctOptionId: matchedOption.id,
      explanation,
      timeLimitSeconds,
      points,
    };

    const validated = quizQuestionSchema.safeParse(candidate);
    if (!validated.success) {
      const firstIssue =
        validated.error.issues[0]?.message ?? "Invalid question structure.";
      return {
        success: false,
        error: {
          code: "BULK_PARSE_ERROR",
          questionNumber: questionNum,
          message: `Question ${questionNum}: ${firstIssue}`,
        },
      };
    }

    parsedQuestions.push(validated.data);
  }

  return {
    success: true,
    data: parsedQuestions,
  };
}


