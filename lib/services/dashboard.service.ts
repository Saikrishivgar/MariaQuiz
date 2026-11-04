import type { SupabaseClient } from "@supabase/supabase-js";

import { listTeacherClassrooms } from "@/lib/services/classroom.service";
import { listTeacherQuizzes } from "@/lib/services/quiz.service";
import type {
  DashboardActivityItem,
  Database,
  ServiceResult,
  TeacherDashboardSummary,
} from "@/types";

if (typeof window !== "undefined") {
  throw new Error(
    "Security Violation: lib/services/dashboard.service.ts must only be executed on the server."
  );
}

export interface DashboardServiceDependencies {
  readonly getSupabaseClient?: () => Promise<SupabaseClient<Database>>;
  readonly isConfigured?: () => boolean;
}

/**
 * Computes the complete Teacher Dashboard Summary:
 * - Total classrooms (plus active vs. archived breakdown)
 * - Total quizzes
 * - Published quizzes
 * - Draft quizzes
 * - Total questions authored
 * - Chronological Recent Activity feed across classrooms and quizzes
 */
export async function getTeacherDashboardSummary(
  deps: DashboardServiceDependencies = {}
): Promise<ServiceResult<TeacherDashboardSummary>> {
  const [classroomsResult, quizzesResult] = await Promise.all([
    listTeacherClassrooms(deps),
    listTeacherQuizzes(deps),
  ]);

  if (!classroomsResult.success) {
    return classroomsResult;
  }

  if (!quizzesResult.success) {
    return quizzesResult;
  }

  const classrooms = classroomsResult.data;
  const quizzes = quizzesResult.data;

  const totalClassrooms = classrooms.length;
  const archivedClassrooms = classrooms.filter((c) => c.isArchived).length;
  const activeClassrooms = totalClassrooms - archivedClassrooms;

  const totalQuizzes = quizzes.length;
  const publishedQuizzes = quizzes.filter((q) => q.isPublished).length;
  const draftQuizzes = totalQuizzes - publishedQuizzes;
  const totalQuestions = quizzes.reduce((sum, q) => sum + q.questionCount, 0);

  const activityItems: DashboardActivityItem[] = [
    ...classrooms.map((c): DashboardActivityItem => ({
      id: `classroom-${c.id}`,
      type: "classroom",
      title: c.name,
      subtitle: [
        c.subject ?? "General Subject",
        c.gradeLevel ? `Grade: ${c.gradeLevel}` : null,
        `Join Code: ${c.joinCode}`,
      ]
        .filter(Boolean)
        .join(" • "),
      statusLabel: c.isArchived ? "Archived" : "Active Cohort",
      href: `/dashboard/classrooms/${c.id}`,
      updatedAt: c.updatedAt,
    })),
    ...quizzes.map((q): DashboardActivityItem => ({
      id: `quiz-${q.id}`,
      type: "quiz",
      title: q.title,
      subtitle: [
        q.classroomName ? `Classroom: ${q.classroomName}` : "Unassigned Quiz",
        `${q.questionCount} ${q.questionCount === 1 ? "question" : "questions"}`,
        `${q.totalPoints} pts`,
      ]
        .filter(Boolean)
        .join(" • "),
      statusLabel: q.isPublished ? "Published" : "Draft",
      href: `/dashboard/quizzes/${q.id}`,
      updatedAt: q.updatedAt,
    })),
  ].sort(
    (a, b) =>
      new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );

  return {
    success: true,
    data: {
      totalClassrooms,
      activeClassrooms,
      archivedClassrooms,
      totalQuizzes,
      publishedQuizzes,
      draftQuizzes,
      totalQuestions,
      recentClassrooms: classrooms.slice(0, 4),
      recentQuizzes: quizzes.slice(0, 4),
      recentActivity: activityItems.slice(0, 8),
    },
  };
}

