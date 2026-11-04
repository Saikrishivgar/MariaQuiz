import { headers } from "next/headers";
import { notFound } from "next/navigation";

import { ProjectorSessionView } from "@/components/sessions/projector-session-view";
import { siteConfig } from "@/lib/config";
import {
  extractRequestOriginFromHeaders,
  resolveApplicationBaseUrl,
} from "@/lib/qr/join-url";
import { getProjectorSessionSnapshot } from "@/lib/services/game-session.service";

export const dynamic = "force-dynamic";

interface ProjectorSessionPageProps {
  readonly params: Promise<{
    readonly sessionId: string;
  }>;
}

export default async function ProjectorSessionPage({
  params,
}: ProjectorSessionPageProps) {
  const { sessionId } = await params;
  const snapshotResult = await getProjectorSessionSnapshot(sessionId);

  if (!snapshotResult.success) {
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
    <ProjectorSessionView
      initialSnapshot={snapshotResult.data}
      appBaseUrl={appBaseUrl}
    />
  );
}
