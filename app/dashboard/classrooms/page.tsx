import type { Metadata } from "next";

import { ClassroomManager } from "@/components/classrooms/classroom-manager";
import { listTeacherClassrooms } from "@/lib/services/classroom.service";

export const metadata: Metadata = {
  title: "Classrooms",
  description:
    "Manage teacher-owned academic classrooms, join codes, and assigned quizzes.",
};

export default async function DashboardClassroomsPage() {
  const result = await listTeacherClassrooms();

  return (
    <ClassroomManager
      initialClassrooms={result.success ? result.data : []}
      initialError={result.success ? null : result.error.message}
    />
  );
}
