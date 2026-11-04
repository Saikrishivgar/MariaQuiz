import type { Metadata } from "next";
import Link from "next/link";
import { AlertCircle, ArrowLeft } from "lucide-react";

import { QuizPreviewView } from "@/components/quizzes/quiz-preview-view";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getQuizPreviewForTeacher } from "@/lib/services/quiz.service";

export const metadata: Metadata = {
  title: "Preview Quiz",
  description:
    "Preview quiz questions in sanitized student mode or teacher answer key mode.",
};

export default async function QuizPreviewPage({
  params,
}: {
  readonly params: Promise<{ quizId: string }>;
}) {
  const { quizId } = await params;
  const previewResult = await getQuizPreviewForTeacher(quizId);

  if (!previewResult.success) {
    return (
      <Card className="border-red-200">
        <CardHeader>
          <div className="flex items-center gap-2 text-red-700">
            <AlertCircle className="h-5 w-5" />
            <CardTitle className="text-red-900">
              Unable to Preview Quiz
            </CardTitle>
          </div>
          <CardDescription>{previewResult.error.message}</CardDescription>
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

  return <QuizPreviewView preview={previewResult.data} />;
}

