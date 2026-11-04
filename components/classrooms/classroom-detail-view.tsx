"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Eye,
  GraduationCap,
  Loader2,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";

import {
  deleteClassroomAction,
  updateClassroomAction,
} from "@/app/actions/classroom.actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ClassroomDetailRecord } from "@/types";

export interface ClassroomDetailViewProps {
  readonly initialClassroom: ClassroomDetailRecord;
}

export function ClassroomDetailView({
  initialClassroom,
}: ClassroomDetailViewProps) {
  const router = useRouter();
  const [classroom, setClassroom] =
    React.useState<ClassroomDetailRecord>(initialClassroom);
  const [name, setName] = React.useState(initialClassroom.name);
  const [subject, setSubject] = React.useState(initialClassroom.subject ?? "");
  const [gradeLevel, setGradeLevel] = React.useState(
    initialClassroom.gradeLevel ?? ""
  );
  const [description, setDescription] = React.useState(
    initialClassroom.description ?? ""
  );
  const [isArchived, setIsArchived] = React.useState(
    initialClassroom.isArchived
  );

  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [successMessage, setSuccessMessage] = React.useState<string | null>(
    null
  );

  async function handleSaveDetails(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setIsSubmitting(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const result = await updateClassroomAction(classroom.id, {
        name,
        subject: subject || null,
        gradeLevel: gradeLevel || null,
        description: description || null,
        isArchived,
      });

      if (!result.success) {
        setErrorMessage(result.error.message);
        return;
      }

      setClassroom((prev) => ({
        ...prev,
        ...result.data,
        quizCount: prev.quizzes.length,
        quizzes: prev.quizzes,
      }));
      setSuccessMessage("Classroom details saved.");
      router.refresh();
    } catch {
      setErrorMessage("Failed to update classroom details.");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleDelete() {
    setIsSubmitting(true);
    setErrorMessage(null);

    try {
      const result = await deleteClassroomAction(classroom.id);
      if (!result.success) {
        setErrorMessage(result.error.message);
        setIsSubmitting(false);
        return;
      }

      router.push("/dashboard/classrooms");
      router.refresh();
    } catch {
      setErrorMessage("Failed to delete classroom.");
      setIsSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <Button asChild variant="outline" size="sm">
          <Link href="/dashboard/classrooms">
            <ArrowLeft className="h-4 w-4" />
            Back to Classrooms
          </Link>
        </Button>

        <div className="flex items-center gap-2">
          <Badge variant="indigo">Join Code: {classroom.joinCode}</Badge>
          <Badge variant={classroom.isArchived ? "secondary" : "success"}>
            {classroom.isArchived ? "Archived Cohort" : "Active Cohort"}
          </Badge>
        </div>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50/90 p-3.5 text-xs font-medium text-red-800"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <span>{errorMessage}</span>
        </div>
      )}

      {successMessage && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50/90 p-3.5 text-xs font-medium text-emerald-900"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
          <span>{successMessage}</span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Edit Classroom Settings */}
        <Card className="lg:col-span-1">
          <CardHeader>
            <div className="flex items-center gap-2">
              <GraduationCap className="h-4 w-4 text-indigo-900" />
              <CardTitle>Classroom Details</CardTitle>
            </div>
            <CardDescription>
              Update cohort information or archive this classroom.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <form onSubmit={handleSaveDetails} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="detail-classroom-name">Classroom Name *</Label>
                <Input
                  id="detail-classroom-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  disabled={isSubmitting}
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="detail-classroom-subject">Subject</Label>
                <Input
                  id="detail-classroom-subject"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  disabled={isSubmitting}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="detail-classroom-grade">Grade Level</Label>
                <Input
                  id="detail-classroom-grade"
                  value={gradeLevel}
                  onChange={(e) => setGradeLevel(e.target.value)}
                  disabled={isSubmitting}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="detail-classroom-desc">Description</Label>
                <textarea
                  id="detail-classroom-desc"
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  disabled={isSubmitting}
                  className="flex w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 shadow-2xs"
                />
              </div>

              <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={isArchived}
                  onChange={(e) => setIsArchived(e.target.checked)}
                  disabled={isSubmitting}
                  className="h-4 w-4 rounded border-slate-300 text-indigo-900"
                />
                Archive this classroom
              </label>

              <Button
                type="submit"
                variant="indigo"
                className="w-full"
                disabled={isSubmitting}
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Saving...
                  </>
                ) : (
                  "Save Classroom Details"
                )}
              </Button>
            </form>

            <div className="border-t border-slate-200 pt-4">
              {!confirmDelete ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="w-full border-red-200 text-red-700 hover:bg-red-50"
                  onClick={() => setConfirmDelete(true)}
                  disabled={isSubmitting}
                >
                  <Trash2 className="h-4 w-4" />
                  Delete Classroom
                </Button>
              ) : (
                <div className="space-y-2 rounded-lg border border-red-200 bg-red-50/80 p-3 text-xs text-red-900">
                  <p className="font-semibold">
                    Are you sure you want to delete this classroom?
                  </p>
                  <p className="text-red-700">
                    Assigned quizzes will remain in your library as unassigned
                    quizzes.
                  </p>
                  <div className="flex gap-2 pt-1">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="flex-1"
                      onClick={() => setConfirmDelete(false)}
                      disabled={isSubmitting}
                    >
                      Cancel
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      className="flex-1 bg-red-700 text-white hover:bg-red-800"
                      onClick={handleDelete}
                      disabled={isSubmitting}
                    >
                      Delete
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Assigned Quizzes List */}
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div>
              <CardTitle>Assigned Quizzes ({classroom.quizzes.length})</CardTitle>
              <CardDescription>
                Quizzes associated with {classroom.name}.
              </CardDescription>
            </div>

            <Button asChild variant="indigo" size="sm">
              <Link
                href={`/dashboard/quizzes?classroomId=${encodeURIComponent(classroom.id)}`}
              >
                <Plus className="h-4 w-4" />
                Manage / Add Quiz
              </Link>
            </Button>
          </CardHeader>
          <CardContent>
            {classroom.quizzes.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50/60 p-8 text-center">
                <BookOpen className="mx-auto h-8 w-8 text-slate-400" />
                <p className="mt-2 text-sm font-semibold text-slate-800">
                  No quizzes assigned to this classroom yet
                </p>
                <p className="mt-1 text-xs text-slate-600">
                  Create a new quiz or assign an existing quiz to{" "}
                  {classroom.name} from the Quizzes workspace.
                </p>
                <Button asChild variant="outline" size="sm" className="mt-4">
                  <Link href="/dashboard/quizzes">Go to Quizzes</Link>
                </Button>
              </div>
            ) : (
              <div className="space-y-3">
                {classroom.quizzes.map((quiz) => (
                  <div
                    key={quiz.id}
                    className="flex flex-col justify-between gap-3 rounded-lg border border-slate-200 p-4 sm:flex-row sm:items-center"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <Badge
                          variant={quiz.isPublished ? "success" : "secondary"}
                        >
                          {quiz.isPublished ? "Published" : "Draft"}
                        </Badge>
                        {quiz.category && (
                          <Badge variant="outline">{quiz.category}</Badge>
                        )}
                      </div>
                      <h4 className="font-semibold text-slate-900">
                        {quiz.title}
                      </h4>
                      <p className="text-xs text-slate-600">
                        {quiz.questionCount}{" "}
                        {quiz.questionCount === 1 ? "question" : "questions"} •{" "}
                        {quiz.totalPoints} total pts • Default{" "}
                        {quiz.defaultTimeLimitSeconds}s/question
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      <Button asChild variant="outline" size="sm">
                        <Link href={`/dashboard/quizzes/${quiz.id}/preview`}>
                          <Eye className="h-3.5 w-3.5" />
                          Preview
                        </Link>
                      </Button>
                      <Button asChild variant="default" size="sm">
                        <Link href={`/dashboard/quizzes/${quiz.id}`}>
                          <Pencil className="h-3.5 w-3.5" />
                          Edit Quiz
                        </Link>
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

