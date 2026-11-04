import type { Metadata } from "next";

import { QuizListManager } from "@/components/quizzes/quiz-list-manager";
import { listTeacherClassrooms } from "@/lib/services/classroom.service";
import { listTeacherQuizzes } from "@/lib/services/quiz.service";

export const metadata: Metadata = {
  title: "Quizzes",
  description:
    "Create, edit, publish, and preview teacher-owned multiple-choice quizzes.",
};

export default async function DashboardQuizzesPage({
  searchParams,
}: {
  readonly searchParams: Promise<{ classroomId?: string }>;
}) {
  const [{ classroomId }, quizzesResult, classroomsResult] = await Promise.all([
    searchParams,
    listTeacherQuizzes(),
    listTeacherClassrooms(),
  ]);

  return (
    <QuizListManager
      initialQuizzes={quizzesResult.success ? quizzesResult.data : []}
      classrooms={classroomsResult.success ? classroomsResult.data : []}
      preselectedClassroomId={classroomId ?? null}
      initialError={quizzesResult.success ? null : quizzesResult.error.message}
    />
  );
}
