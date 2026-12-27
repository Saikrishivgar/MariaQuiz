import { NextResponse } from "next/server";
import { z } from "zod";

import {
  advanceToNextQuestion,
  endGameSession,
  removeParticipantFromSession,
  startGameSession,
  togglePauseGameSession,
  updateLiveQuestionPhase,
} from "@/lib/services/game-session.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const sessionControlSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start") }).strict(),
  z
    .object({
      action: z.literal("phase"),
      targetPhase: z.enum(["question_closed", "leaderboard"]),
      expectedQuestionIndex: z.number().int().min(0).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("next"),
      expectedQuestionIndex: z.number().int().min(0).optional(),
    })
    .strict(),
  z.object({ action: z.literal("pause") }).strict(),
  z.object({ action: z.literal("resume") }).strict(),
  z.object({ action: z.literal("end") }).strict(),
  z
    .object({
      action: z.literal("remove_participant"),
      participantId: z.string().uuid("Invalid participant ID."),
    })
    .strict(),
]);

function mapControlErrorStatus(code: string): number {
  switch (code) {
    case "VALIDATION_ERROR":
    case "QUIZ_EMPTY":
    case "INVALID_STATE_TRANSITION":
      return 400;
    case "UNAUTHORIZED":
      return 401;
    case "FORBIDDEN_ROLE":
    case "FORBIDDEN_OWNERSHIP_MISMATCH":
      return 403;
    case "SESSION_NOT_FOUND":
      return 404;
    case "STALE_STATE_CONFLICT":
      return 409;
    case "SUPABASE_NOT_CONFIGURED":
      return 503;
    default:
      return 500;
  }
}

export async function POST(
  request: Request,
  context: { readonly params: Promise<{ readonly sessionId: string }> }
): Promise<NextResponse> {
  const { sessionId } = await context.params;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      {
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid JSON request body.",
        },
      },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  const parsed = sessionControlSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message:
            parsed.error.issues[0]?.message ?? "Invalid session control action.",
        },
      },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  const cmd = parsed.data;
  let result;

  switch (cmd.action) {
    case "start":
      result = await startGameSession(sessionId);
      break;
    case "phase":
      result = await updateLiveQuestionPhase(
        sessionId,
        cmd.targetPhase,
        {},
        { expectedQuestionIndex: cmd.expectedQuestionIndex }
      );
      break;
    case "next":
      result = await advanceToNextQuestion(
        sessionId,
        {},
        { expectedQuestionIndex: cmd.expectedQuestionIndex }
      );
      break;
    case "pause":
      result = await togglePauseGameSession(sessionId, true);
      break;
    case "resume":
      result = await togglePauseGameSession(sessionId, false);
      break;
    case "end":
      result = await endGameSession(sessionId);
      break;
    case "remove_participant":
      result = await removeParticipantFromSession(sessionId, cmd.participantId);
      break;
  }

  if (!result.success) {
    return NextResponse.json(result, {
      status: mapControlErrorStatus(result.error.code),
      headers: { "Cache-Control": "no-store" },
    });
  }

  return NextResponse.json(result, {
    status: 200,
    headers: { "Cache-Control": "no-store" },
  });
}
