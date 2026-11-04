import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, AlertCircle } from "lucide-react";

import { ClassroomDetailView } from "@/components/classrooms/classroom-detail-view";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getTeacherClassroomById } from "@/lib/services/classroom.service";

export const metadata: Metadata = {
  title: "Classroom Details",
  description: "View and manage classroom cohort details and assigned quizzes.",
};

export default async function ClassroomDetailPage({
  params,
}: {
  readonly params: Promise<{ classroomId: string }>;
}) {
  const { classroomId } = await params;
  const result = await getTeacherClassroomById(classroomId);

  if (!result.success) {
    return (
      <Card className="border-red-200">
        <CardHeader>
          <div className="flex items-center gap-2 text-red-700">
            <AlertCircle className="h-5 w-5" />
            <CardTitle className="text-red-900">
              Unable to Load Classroom
            </CardTitle>
          </div>
          <CardDescription>{result.error.message}</CardDescription>
        </CardHeader>
        <CardContent>
          <Button asChild variant="outline" size="sm">
            <Link href="/dashboard/classrooms">
              <ArrowLeft className="h-4 w-4" />
              Back to Classrooms
            </Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  return <ClassroomDetailView initialClassroom={result.data} />;
}

