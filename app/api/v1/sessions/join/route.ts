import { NextResponse } from "next/server";

import { registerStudentParticipantSession } from "@/lib/services/student-session.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function mapJoinErrorStatus(code: string): number {
  switch (code) {
    case "VALIDATION_ERROR":
      return 400;
    case "SESSION_NOT_FOUND":
      return 404;
    case "DUPLICATE_NICKNAME":
      return 409;
    case "SUPABASE_NOT_CONFIGURED":
      return 503;
    default:
      return 500;
  }
}

export async function POST(request: Request): Promise<NextResponse> {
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

  const candidate =
    body && typeof body === "object"
      ? (body as { gamePin?: string; nickname?: string })
      : {};

  const result = await registerStudentParticipantSession({
    gamePin: typeof candidate.gamePin === "string" ? candidate.gamePin : "",
    nickname: typeof candidate.nickname === "string" ? candidate.nickname : "",
  });

  if (!result.success) {
    return NextResponse.json(result, {
      status: mapJoinErrorStatus(result.error.code),
      headers: { "Cache-Control": "no-store" },
    });
  }

  return NextResponse.json(result, {
    status: 200,
    headers: { "Cache-Control": "no-store" },
  });
}
