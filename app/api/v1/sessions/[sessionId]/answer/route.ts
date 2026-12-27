import { NextResponse } from "next/server";

import { submitLiveCompetitionAnswer } from "@/lib/services/game-session.service";
import type { LiveAnswerSubmissionAck, ServiceResult } from "@/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function mapAnswerErrorStatus(code: string): number {
  switch (code) {
    case "VALIDATION_ERROR":
      return 400;
    case "STUDENT_UNAUTHORIZED":
    case "INVALID_SESSION_COOKIE":
      return 401;
    case "FORBIDDEN_IMPERSONATION":
      return 403;
    case "DUPLICATE_SUBMISSION":
      return 409;
    case "DEADLINE_EXPIRED":
      return 410;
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

  const payload =
    body && typeof body === "object"
      ? (body as {
          questionId?: string;
          selectedOptionId?: string;
          responseTimeMs?: number;
        })
      : {};

  const questionId =
    typeof payload.questionId === "string" ? payload.questionId : "";
  const selectedOptionId =
    typeof payload.selectedOptionId === "string"
      ? payload.selectedOptionId
      : "";
  const responseTimeMs =
    typeof payload.responseTimeMs === "number" ? payload.responseTimeMs : 0;

  const result = await submitLiveCompetitionAnswer({
    sessionId,
    questionId,
    selectedOptionId,
    responseTimeMs,
  });

  if (!result.success) {
    return NextResponse.json(result, {
      status: mapAnswerErrorStatus(result.error.code),
      headers: { "Cache-Control": "no-store" },
    });
  }

  // Strictly omit correctness and points until teacher closes the question
  const ack: ServiceResult<LiveAnswerSubmissionAck> = {
    success: true,
    data: {
      questionId,
      selectedOptionId,
      locked: true,
    },
  };

  return NextResponse.json(ack, {
    status: 200,
    headers: { "Cache-Control": "no-store" },
  });
}
