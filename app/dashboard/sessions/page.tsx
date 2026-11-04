import { redirect } from "next/navigation";

import { TeacherSessionsHub } from "@/components/sessions/teacher-sessions-hub";
import { listTeacherGameSessions } from "@/lib/services/game-session.service";
import { listTeacherQuizzes } from "@/lib/services/quiz.service";

export const dynamic = "force-dynamic";

interface TeacherSessionsPageProps {
  readonly searchParams: Promise<{
    readonly quizId?: string;
  }>;
}

export default async function TeacherSessionsPage({
  searchParams,
}: TeacherSessionsPageProps) {
  const resolvedParams = await searchParams;
  const [quizzesResult, sessionsResult] = await Promise.all([
    listTeacherQuizzes(),
    listTeacherGameSessions(),
  ]);

  if (!quizzesResult.success) {
    redirect("/login");
  }

  const publishedQuizzes = quizzesResult.data.filter(
    (q) => q.isPublished && q.questionCount > 0
  );
  const initialSessions = sessionsResult.success ? sessionsResult.data : [];
  const initialSessionsError = !sessionsResult.success
    ? sessionsResult.error.message
    : null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Live Multiplayer & Exam Sessions
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Host real-time Kahoot-style classroom competitions or timed exams with
          6-digit Game PINs and projector displays.
        </p>
      </div>

      <TeacherSessionsHub
        publishedQuizzes={publishedQuizzes}
        initialSessions={initialSessions}
        defaultQuizId={resolvedParams.quizId}
        initialErrorMessage={initialSessionsError}
      />
    </div>
  );
}
