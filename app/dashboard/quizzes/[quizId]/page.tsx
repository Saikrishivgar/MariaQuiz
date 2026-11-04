import type { Metadata } from "next";
import Link from "next/link";
import { AlertCircle, ArrowLeft } from "lucide-react";

import { QuizEditorView } from "@/components/quizzes/quiz-editor-view";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { listTeacherClassrooms } from "@/lib/services/classroom.service";
import { getTeacherQuizById } from "@/lib/services/quiz.service";

export const metadata: Metadata = {
  title: "Quiz & Question Editor",
  description:
    "Edit quiz settings and author multiple-choice questions with duration and points.",
};

export default async function QuizDetailEditorPage({
  params,
}: {
  readonly params: Promise<{ quizId: string }>;
}) {
  const { quizId } = await params;
  const [quizResult, classroomsResult] = await Promise.all([
    getTeacherQuizById(quizId),
    listTeacherClassrooms(),
  ]);

  if (!quizResult.success) {
    return (
      <Card className="border-red-200">
        <CardHeader>
          <div className="flex items-center gap-2 text-red-700">
            <AlertCircle className="h-5 w-5" />
            <CardTitle className="text-red-900">Unable to Load Quiz</CardTitle>
          </div>
          <CardDescription>{quizResult.error.message}</CardDescription>
        </CardHeader>
        <CardContent>
          <Button asChild variant="outline" size="sm">
            <Link href="/dashboard/quizzes">
              <ArrowLeft className="h-4 w-4" />
              Back to Quizzes
            </Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <QuizEditorView
      initialQuiz={quizResult.data}
      classrooms={classroomsResult.success ? classroomsResult.data : []}
    />
  );
}

