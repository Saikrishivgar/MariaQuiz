import crypto from "node:crypto";
import { NextResponse } from "next/server";

import {
  getProjectorSessionSnapshot,
  getStudentGameplaySnapshot,
  getTeacherHostedSessionDetail,
} from "@/lib/services/game-session.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = "private, no-cache, no-store, must-revalidate";

function mapSnapshotErrorStatus(code: string): number {
  switch (code) {
    case "VALIDATION_ERROR":
      return 400;
    case "UNAUTHORIZED":
    case "STUDENT_UNAUTHORIZED":
    case "INVALID_SESSION_COOKIE":
      return 401;
    case "FORBIDDEN_ROLE":
    case "FORBIDDEN_OWNERSHIP_MISMATCH":
    case "FORBIDDEN_IMPERSONATION":
      return 403;
    case "SESSION_NOT_FOUND":
      return 404;
    case "SUPABASE_NOT_CONFIGURED":
    case "DATABASE_MIGRATION_REQUIRED":
      return 503;
    default:
      return 500;
  }
}

/**
 * Computes a deterministic weak ETag ignoring volatile heartbeat/clock fields
 * (`serverNow`, `lastSeenAt`, `createdAt`, `updatedAt` on derived objects) so
 * unchanged polls return `304 Not Modified` with zero JSON payload.
 */
function computeStableSnapshotEtag(view: string, data: unknown): string {
  const hash = crypto.createHash("sha1");
  hash.update(view);
  hash.update(":");
  hash.update(
    JSON.stringify(data, (key, value) => {
      if (key === "serverNow" || key === "lastSeenAt") {
        return undefined;
      }
      if (view !== "teacher" && (key === "createdAt" || key === "updatedAt")) {
        return undefined;
      }
      return value;
    })
  );
  return `"${hash.digest("hex").slice(0, 20)}"`;
}

export async function GET(
  request: Request,
  context: { readonly params: Promise<{ readonly sessionId: string }> }
): Promise<NextResponse> {
  const { sessionId } = await context.params;
  const url = new URL(request.url);
  const view = url.searchParams.get("view") ?? "projector";
  const serverNowHeader = new Date().toISOString();

  if (view !== "student" && view !== "projector" && view !== "teacher") {
    return NextResponse.json(
      {
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Query parameter `view` must be one of: student, projector, teacher.",
        },
      },
      {
        status: 400,
        headers: {
          "Cache-Control": NO_STORE_HEADERS,
          "X-Server-Now": serverNowHeader,
        },
      }
    );
  }

  const result =
    view === "student"
      ? await getStudentGameplaySnapshot(sessionId)
      : view === "teacher"
        ? await getTeacherHostedSessionDetail(sessionId)
        : await getProjectorSessionSnapshot(sessionId);

  if (!result.success) {
    return NextResponse.json(result, {
      status: mapSnapshotErrorStatus(result.error.code),
      headers: {
        "Cache-Control": NO_STORE_HEADERS,
        "X-Server-Now": serverNowHeader,
      },
    });
  }

  const responseServerNow =
    "serverNow" in result.data && typeof result.data.serverNow === "string"
      ? result.data.serverNow
      : serverNowHeader;

  const etag = computeStableSnapshotEtag(view, result.data);
  const ifNoneMatch = request.headers.get("if-none-match");

  if (ifNoneMatch && ifNoneMatch.trim() === etag) {
    return new NextResponse(null, {
      status: 304,
      headers: {
        ETag: etag,
        "Cache-Control": NO_STORE_HEADERS,
        "X-Server-Now": responseServerNow,
      },
    });
  }

  return NextResponse.json(result, {
    status: 200,
    headers: {
      ETag: etag,
      "Cache-Control": NO_STORE_HEADERS,
      "X-Server-Now": responseServerNow,
    },
  });
}
