import { redirect } from "next/navigation";

import { StudentGameplayView } from "@/components/sessions/student-gameplay-view";
import { getStudentGameplaySnapshot } from "@/lib/services/game-session.service";
import { getActiveStudentCookiePayload } from "@/lib/services/student-session.service";

export const dynamic = "force-dynamic";

interface StudentPlayPageProps {
  readonly params: Promise<{
    readonly sessionId: string;
  }>;
}

export default async function StudentPlayPage({
  params,
}: StudentPlayPageProps) {
  const { sessionId } = await params;

  const cookiePayload = await getActiveStudentCookiePayload(sessionId);
  if (!cookiePayload) {
    redirect("/join");
  }

  const snapshotResult = await getStudentGameplaySnapshot(sessionId);

  if (!snapshotResult.success) {
    redirect("/join");
  }

  return <StudentGameplayView initialSnapshot={snapshotResult.data} />;
}
