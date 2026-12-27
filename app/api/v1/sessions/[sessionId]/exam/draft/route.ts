import { NextResponse } from "next/server";

import { saveStudentExamDraftAnswer } from "@/lib/services/game-session.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function mapDraftErrorStatus(code: string): number {
  switch (code) {
    case "VALIDATION_ERROR":
      return 400;
    case "STUDENT_UNAUTHORIZED":
    case "INVALID_SESSION_COOKIE":
      return 401;
    case "FORBIDDEN_IMPERSONATION":
      return 403;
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
      ? (body as { questionId?: string; selectedOptionId?: string })
      : {};

  const result = await saveStudentExamDraftAnswer({
    sessionId,
    questionId:
      typeof payload.questionId === "string" ? payload.questionId : "",
    selectedOptionId:
      typeof payload.selectedOptionId === "string"
        ? payload.selectedOptionId
        : "",
  });

  if (!result.success) {
    return NextResponse.json(result, {
      status: mapDraftErrorStatus(result.error.code),
      headers: { "Cache-Control": "no-store" },
    });
  }

  return NextResponse.json(result, {
    status: 200,
    headers: { "Cache-Control": "no-store" },
  });
}
