"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Clock,
  Eye,
  FileText,
  GraduationCap,
  Loader2,
  Pencil,
  Plus,
  Radio,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";

import {
  createQuizAction,
  deleteQuizAction,
  setQuizPublishStatusAction,
} from "@/app/actions/quiz.actions";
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
import type { ClassroomRecord, QuizSummaryRecord } from "@/types";

export interface QuizListManagerProps {
  readonly initialQuizzes: readonly QuizSummaryRecord[];
  readonly classrooms: readonly ClassroomRecord[];
  readonly preselectedClassroomId?: string | null;
  readonly initialError?: string | null;
}

export function QuizListManager({
  initialQuizzes,
  classrooms,
  preselectedClassroomId = null,
  initialError = null,
}: QuizListManagerProps) {
  const router = useRouter();
  const [quizzes, setQuizzes] =
    React.useState<readonly QuizSummaryRecord[]>(initialQuizzes);
  const [searchQuery, setSearchQuery] = React.useState("");
  const [stateFilter, setStateFilter] = React.useState<
    "all" | "published" | "draft"
  >("all");

  // Create form state
  const [showCreateForm, setShowCreateForm] = React.useState(
    Boolean(preselectedClassroomId)
  );
  const [title, setTitle] = React.useState("");
  const [category, setCategory] = React.useState("");
  const [classroomId, setClassroomId] = React.useState(
    preselectedClassroomId ?? ""
  );
  const [description, setDescription] = React.useState("");
  const [defaultTimeLimitSeconds, setDefaultTimeLimitSeconds] =
    React.useState(30);
  const [defaultPoints, setDefaultPoints] = React.useState(1000);
  const [shuffleQuestions, setShuffleQuestions] = React.useState(false);
  const [shuffleOptions, setShuffleOptions] = React.useState(false);

  // Delete confirmation state
  const [confirmDeleteId, setConfirmDeleteId] = React.useState<string | null>(
    null
  );

  // Feedback & loading states
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [feedbackError, setFeedbackError] = React.useState<string | null>(
    initialError
  );
  const [fieldErrors, setFieldErrors] = React.useState<
    Record<string, string[]>
  >({});
  const [feedbackSuccess, setFeedbackSuccess] = React.useState<string | null>(
    null
  );

  const filteredQuizzes = React.useMemo(() => {
    return quizzes.filter((quiz) => {
      if (stateFilter === "published" && !quiz.isPublished) return false;
      if (stateFilter === "draft" && quiz.isPublished) return false;

      if (!searchQuery.trim()) return true;
      const q = searchQuery.trim().toLowerCase();
      return (
        quiz.title.toLowerCase().includes(q) ||
        (quiz.category ?? "").toLowerCase().includes(q) ||
        (quiz.classroomName ?? "").toLowerCase().includes(q) ||
        (quiz.description ?? "").toLowerCase().includes(q)
      );
    });
  }, [quizzes, searchQuery, stateFilter]);

  async function handleCreateQuiz(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setIsSubmitting(true);
    setFeedbackError(null);
    setFeedbackSuccess(null);
    setFieldErrors({});

    try {
      const result = await createQuizAction({
        title,
        category: category || null,
        classroomId: classroomId || null,
        description: description || null,
        defaultTimeLimitSeconds,
        defaultPoints,
        shuffleQuestions,
        shuffleOptions,
        isPublished: false,
      });

      if (!result.success) {
        setFeedbackError(result.error.message);
        if (result.error.fieldErrors) {
          setFieldErrors(result.error.fieldErrors);
        }
        setIsSubmitting(false);
        return;
      }

      // Navigate directly to the quiz question editor so the teacher can add MCQ questions
      router.push(`/dashboard/quizzes/${result.data.id}`);
      router.refresh();
    } catch {
      setFeedbackError("An unexpected error occurred while creating the quiz.");
      setIsSubmitting(false);
    }
  }

  async function handleTogglePublish(quiz: QuizSummaryRecord) {
    setIsSubmitting(true);
    setFeedbackError(null);
    setFeedbackSuccess(null);

    try {
      const nextStatus = !quiz.isPublished;
      const result = await setQuizPublishStatusAction(quiz.id, nextStatus);
      if (!result.success) {
        setFeedbackError(result.error.message);
        return;
      }

      setQuizzes((prev) =>
        prev.map((item) =>
          item.id === quiz.id
            ? { ...item, isPublished: result.data.isPublished }
            : item
        )
      );
      setFeedbackSuccess(
        `Quiz "${quiz.title}" is now ${result.data.isPublished ? "Published" : "in Draft mode"}.`
      );
      router.refresh();
    } catch {
      setFeedbackError("Failed to update quiz publication status.");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleDeleteQuiz(quiz: QuizSummaryRecord) {
    setIsSubmitting(true);
    setFeedbackError(null);
    setFeedbackSuccess(null);

    try {
      const result = await deleteQuizAction(quiz.id);
      if (!result.success) {
        setFeedbackError(result.error.message);
        return;
      }

      setQuizzes((prev) => prev.filter((item) => item.id !== quiz.id));
      setConfirmDeleteId(null);
      setFeedbackSuccess(`Quiz "${quiz.title}" was deleted.`);
      router.refresh();
    } catch {
      setFeedbackError("Failed to delete quiz.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="flex flex-col justify-between gap-4 rounded-xl border border-slate-200/90 bg-white p-6 shadow-2xs sm:flex-row sm:items-center">
        <div>
          <div className="flex items-center gap-2">
            <Badge variant="indigo">Assessment Authoring</Badge>
            <span className="text-xs text-slate-500">
              {quizzes.length} {quizzes.length === 1 ? "quiz" : "quizzes"} (
              {quizzes.filter((q) => q.isPublished).length} published,{" "}
              {quizzes.filter((q) => !q.isPublished).length} draft)
            </span>
          </div>
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-900">
            Teacher Quizzes
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Create quizzes, author multiple-choice questions with timed scoring,
            preview assessments, and manage draft vs. published states.
          </p>
        </div>

        <Button
          type="button"
          variant={showCreateForm ? "outline" : "indigo"}
          onClick={() => {
            setShowCreateForm((prev) => !prev);
            setFeedbackError(null);
            setFieldErrors({});
          }}
        >
          {showCreateForm ? (
            <>
              <X className="h-4 w-4" />
              Close Form
            </>
          ) : (
            <>
              <Plus className="h-4 w-4" />
              Create Quiz
            </>
          )}
        </Button>
      </div>

      {/* Feedback Alerts */}
      {feedbackError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50/90 p-3.5 text-xs font-medium text-red-800"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <span>{feedbackError}</span>
        </div>
      )}

      {feedbackSuccess && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50/90 p-3.5 text-xs font-medium text-emerald-900"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
          <span>{feedbackSuccess}</span>
        </div>
      )}

      {/* Create Quiz Card */}
      {showCreateForm && (
        <Card className="border-indigo-200/80 bg-indigo-50/20">
          <CardHeader>
            <CardTitle className="text-lg">Create a New Quiz</CardTitle>
            <CardDescription>
              Configure your quiz defaults. After creation, you will be taken to
              the Question Builder to add multiple-choice questions and publish.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreateQuiz} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="quiz-title">Quiz Title *</Label>
                  <Input
                    id="quiz-title"
                    placeholder="e.g., Data Structures & Algorithms Midterm"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    disabled={isSubmitting}
                    required
                  />
                  {fieldErrors.title?.[0] && (
                    <p className="text-xs text-red-600">
                      {fieldErrors.title[0]}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="quiz-category">Category / Topic</Label>
                  <Input
                    id="quiz-category"
                    placeholder="e.g., Algorithms, Organic Chemistry, History"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    disabled={isSubmitting}
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="quiz-classroom">
                    Assign to Classroom (Optional)
                  </Label>
                  <select
                    id="quiz-classroom"
                    value={classroomId}
                    onChange={(e) => setClassroomId(e.target.value)}
                    disabled={isSubmitting}
                    className="flex h-10 w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 shadow-2xs focus-visible:border-indigo-700 focus-visible:outline-none"
                  >
                    <option value="">Unassigned (General Library)</option>
                    {classrooms
                      .filter((c) => !c.isArchived)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({c.joinCode})
                        </option>
                      ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="quiz-default-time">
                      Default Duration (s)
                    </Label>
                    <Input
                      id="quiz-default-time"
                      type="number"
                      min={5}
                      max={600}
                      value={defaultTimeLimitSeconds}
                      onChange={(e) =>
                        setDefaultTimeLimitSeconds(Number(e.target.value))
                      }
                      disabled={isSubmitting}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="quiz-default-points">Default Points</Label>
                    <Input
                      id="quiz-default-points"
                      type="number"
                      min={100}
                      max={10000}
                      step={50}
                      value={defaultPoints}
                      onChange={(e) =>
                        setDefaultPoints(Number(e.target.value))
                      }
                      disabled={isSubmitting}
                    />
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="quiz-description">Description (Optional)</Label>
                <textarea
                  id="quiz-description"
                  rows={2}
                  placeholder="Describe the learning objectives or instructions for this quiz..."
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  disabled={isSubmitting}
                  className="flex w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 shadow-2xs"
                />
              </div>

              <div className="flex flex-wrap gap-6 pt-1">
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={shuffleQuestions}
                    onChange={(e) => setShuffleQuestions(e.target.checked)}
                    disabled={isSubmitting}
                    className="h-4 w-4 rounded border-slate-300 text-indigo-900"
                  />
                  Shuffle question order during live sessions
                </label>

                <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={shuffleOptions}
                    onChange={(e) => setShuffleOptions(e.target.checked)}
                    disabled={isSubmitting}
                    className="h-4 w-4 rounded border-slate-300 text-indigo-900"
                  />
                  Shuffle answer options
                </label>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setShowCreateForm(false)}
                  disabled={isSubmitting}
                >
                  Cancel
                </Button>
                <Button type="submit" variant="indigo" disabled={isSubmitting}>
                  {isSubmitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Creating Quiz...
                    </>
                  ) : (
                    <>
                      <Plus className="h-4 w-4" />
                      Create & Add Questions
                    </>
                  )}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {/* Search & Publication State Filter */}
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
          <Input
            placeholder="Search quizzes by title, category, or classroom..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-9"
          />
        </div>

        <div className="flex items-center gap-1.5">
          {(["all", "published", "draft"] as const).map((filter) => (
            <Button
              key={filter}
              type="button"
              size="sm"
              variant={stateFilter === filter ? "default" : "outline"}
              onClick={() => setStateFilter(filter)}
              className="capitalize"
            >
              {filter}
            </Button>
          ))}
        </div>
      </div>

      {/* Empty State */}
      {filteredQuizzes.length === 0 ? (
        <Card className="border-dashed border-slate-300 bg-slate-50/50">
          <CardContent className="flex flex-col items-center justify-center py-12 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-indigo-50 text-indigo-900">
              <BookOpen className="h-6 w-6" />
            </div>
            <h3 className="mt-4 text-base font-semibold text-slate-900">
              {quizzes.length === 0
                ? "No quizzes authored yet"
                : "No quizzes match your current filter"}
            </h3>
            <p className="mt-1 max-w-md text-xs text-slate-600">
              {quizzes.length === 0
                ? "Create your first quiz to start adding multiple-choice questions, configuring durations and points, and previewing assessments."
                : "Try clearing your search query or switching between All, Published, and Draft filters."}
            </p>
            {quizzes.length === 0 && !showCreateForm && (
              <Button
                type="button"
                variant="indigo"
                size="sm"
                className="mt-4"
                onClick={() => setShowCreateForm(true)}
              >
                <Plus className="h-4 w-4" />
                Create Your First Quiz
              </Button>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {filteredQuizzes.map((quiz) => {
            const isConfirmingDelete = confirmDeleteId === quiz.id;

            return (
              <Card key={quiz.id} className="flex flex-col justify-between">
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge
                        variant={quiz.isPublished ? "success" : "secondary"}
                      >
                        {quiz.isPublished ? "Published" : "Draft"}
                      </Badge>
                      {quiz.category && (
                        <Badge variant="outline">{quiz.category}</Badge>
                      )}
                      {quiz.classroomName && (
                        <Badge variant="indigo">
                          <GraduationCap className="h-3 w-3" />
                          {quiz.classroomName}
                        </Badge>
                      )}
                    </div>

                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="text-red-700 hover:bg-red-50 hover:text-red-800"
                      onClick={() => setConfirmDeleteId(quiz.id)}
                      disabled={isSubmitting}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>

                  <CardTitle className="pt-2 text-lg">
                    <Link
                      href={`/dashboard/quizzes/${quiz.id}`}
                      className="hover:text-indigo-900 hover:underline"
                    >
                      {quiz.title}
                    </Link>
                  </CardTitle>
                  {quiz.description && (
                    <CardDescription className="line-clamp-2">
                      {quiz.description}
                    </CardDescription>
                  )}
                </CardHeader>

                <CardContent className="space-y-4">
                  <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
                    <span className="inline-flex items-center gap-1 font-medium text-slate-800">
                      <FileText className="h-3.5 w-3.5 text-indigo-900" />
                      {quiz.questionCount}{" "}
                      {quiz.questionCount === 1 ? "question" : "questions"}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Sparkles className="h-3.5 w-3.5 text-amber-600" />
                      {quiz.totalPoints} total pts
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5 text-slate-500" />
                      {quiz.defaultTimeLimitSeconds}s default
                    </span>
                  </div>

                  {isConfirmingDelete && (
                    <div className="rounded-lg border border-red-200 bg-red-50/80 p-3 text-xs text-red-900">
                      <p className="font-semibold">
                        Delete quiz &ldquo;{quiz.title}&rdquo;?
                      </p>
                      <p className="mt-1 text-red-700">
                        This will permanently remove the quiz and its{" "}
                        {quiz.questionCount} questions.
                      </p>
                      <div className="mt-3 flex justify-end gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setConfirmDeleteId(null)}
                          disabled={isSubmitting}
                        >
                          Cancel
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          className="bg-red-700 text-white hover:bg-red-800"
                          onClick={() => handleDeleteQuiz(quiz)}
                          disabled={isSubmitting}
                        >
                          {isSubmitting ? "Deleting..." : "Confirm Delete"}
                        </Button>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => handleTogglePublish(quiz)}
                      disabled={isSubmitting}
                    >
                      {quiz.isPublished ? "Revert to Draft" : "Publish Quiz"}
                    </Button>

                    <div className="flex flex-wrap items-center gap-2">
                      {quiz.isPublished && quiz.questionCount > 0 && (
                        <Button asChild variant="secondary" size="sm">
                          <Link href={`/dashboard/sessions?quizId=${quiz.id}`}>
                            <Radio className="h-3.5 w-3.5 text-indigo-900" />
                            Host Live / Exam
                          </Link>
                        </Button>
                      )}
                      <Button asChild variant="outline" size="sm">
                        <Link href={`/dashboard/quizzes/${quiz.id}/preview`}>
                          <Eye className="h-3.5 w-3.5" />
                          Preview
                        </Link>
                      </Button>
                      <Button asChild variant="indigo" size="sm">
                        <Link href={`/dashboard/quizzes/${quiz.id}`}>
                          <Pencil className="h-3.5 w-3.5" />
                          Manage Questions
                        </Link>
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
