import { headers } from "next/headers";
import { notFound } from "next/navigation";

import { TeacherSessionHostConsole } from "@/components/sessions/teacher-session-host-console";
import { siteConfig } from "@/lib/config";
import {
  extractRequestOriginFromHeaders,
  resolveApplicationBaseUrl,
} from "@/lib/qr/join-url";
import { getTeacherHostedSessionDetail } from "@/lib/services/game-session.service";

export const dynamic = "force-dynamic";

interface TeacherSessionDetailPageProps {
  readonly params: Promise<{
    readonly sessionId: string;
  }>;
}

export default async function TeacherSessionDetailPage({
  params,
}: TeacherSessionDetailPageProps) {
  const { sessionId } = await params;
  const detailResult = await getTeacherHostedSessionDetail(sessionId);

  if (!detailResult.success) {
    notFound();
  }

  const requestHeaders = await headers();
  const requestOrigin = extractRequestOriginFromHeaders(requestHeaders);
  let appBaseUrl = siteConfig.url;
  try {
    appBaseUrl = resolveApplicationBaseUrl({ requestOrigin });
  } catch {
    appBaseUrl = requestOrigin ?? siteConfig.url;
  }

  return (
    <TeacherSessionHostConsole
      initialDetail={detailResult.data}
      appBaseUrl={appBaseUrl}
    />
  );
}
