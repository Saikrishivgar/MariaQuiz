"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Eye,
  FileSpreadsheet,
  HelpCircle,
  Loader2,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
} from "lucide-react";

import {
  addQuizQuestionAction,
  bulkAddQuizQuestionsAction,
  deleteQuizAction,
  deleteQuizQuestionAction,
  setQuizPublishStatusAction,
  updateQuizAction,
  updateQuizQuestionAction,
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
import { parseBulkQuestionsText } from "@/lib/validations/quiz.schema";
import type {
  ClassroomRecord,
  QuestionOption,
  QuestionType,
  QuizDetailRecord,
  QuizQuestionRecord,
} from "@/types";

export interface QuizEditorViewProps {
  readonly initialQuiz: QuizDetailRecord;
  readonly classrooms: readonly ClassroomRecord[];
}

const SAMPLE_BULK_QUESTIONS_TEXT = `Q1. What is the time complexity of binary search?
A. O(n)
B. O(log n)
C. O(n²)
D. O(1)
ANSWER: B
EXPLANATION: Binary search repeatedly divides the search space in half.

Q2. Which data structure follows FIFO?
A. Stack
B. Queue
C. Tree
D. Graph
ANSWER: B
EXPLANATION: A queue follows First In, First Out.

Q3. Which language is commonly used for AI development?
A. HTML
B. CSS
C. Python
D. XML
ANSWER: C`;

function createDefaultOptions(): QuestionOption[] {
  return [
    { id: "opt-a", text: "" },
    { id: "opt-b", text: "" },
    { id: "opt-c", text: "" },
    { id: "opt-d", text: "" },
  ];
}

export function QuizEditorView({
  initialQuiz,
  classrooms,
}: QuizEditorViewProps) {
  const router = useRouter();
  const [quiz, setQuiz] = React.useState<QuizDetailRecord>(initialQuiz);

  // Quiz Metadata state
  const [title, setTitle] = React.useState(initialQuiz.title);
  const [category, setCategory] = React.useState(initialQuiz.category ?? "");
  const [classroomId, setClassroomId] = React.useState(
    initialQuiz.classroomId ?? ""
  );
  const [description, setDescription] = React.useState(
    initialQuiz.description ?? ""
  );
  const [defaultTimeLimitSeconds, setDefaultTimeLimitSeconds] = React.useState(
    initialQuiz.defaultTimeLimitSeconds
  );
  const [defaultPoints, setDefaultPoints] = React.useState(
    initialQuiz.defaultPoints
  );
  const [shuffleQuestions, setShuffleQuestions] = React.useState(
    initialQuiz.shuffleQuestions
  );
  const [shuffleOptions, setShuffleOptions] = React.useState(
    initialQuiz.shuffleOptions
  );

  // Question Builder state
  const [editingQuestionId, setEditingQuestionId] = React.useState<
    string | null
  >(null);
  const [questionType, setQuestionType] =
    React.useState<QuestionType>("multiple_choice");
  const [questionText, setQuestionText] = React.useState("");
  const [options, setOptions] = React.useState<QuestionOption[]>(
    createDefaultOptions()
  );
  const [correctOptionId, setCorrectOptionId] = React.useState("opt-a");
  const [timeLimitSeconds, setTimeLimitSeconds] = React.useState(
    initialQuiz.defaultTimeLimitSeconds
  );
  const [points, setPoints] = React.useState(initialQuiz.defaultPoints);
  const [explanation, setExplanation] = React.useState("");

  // UI & feedback state
  const [authorMode, setAuthorMode] = React.useState<"single" | "bulk">(
    "single"
  );
  const [bulkRawText, setBulkRawText] = React.useState("");
  const [isSubmittingQuiz, setIsSubmittingQuiz] = React.useState(false);
  const [isSubmittingQuestion, setIsSubmittingQuestion] = React.useState(false);
  const [confirmDeleteQuiz, setConfirmDeleteQuiz] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [successMessage, setSuccessMessage] = React.useState<string | null>(
    null
  );

  const bulkParsePreview = React.useMemo(() => {
    if (!bulkRawText.trim()) return null;
    return parseBulkQuestionsText(bulkRawText, {
      defaultTimeLimitSeconds,
      defaultPoints,
    });
  }, [bulkRawText, defaultTimeLimitSeconds, defaultPoints]);

  function resetQuestionBuilder() {
    setEditingQuestionId(null);
    setQuestionType("multiple_choice");
    setQuestionText("");
    setOptions(createDefaultOptions());
    setCorrectOptionId("opt-a");
    setTimeLimitSeconds(defaultTimeLimitSeconds);
    setPoints(defaultPoints);
    setExplanation("");
  }

  function handleQuestionTypeChange(nextType: QuestionType) {
    setQuestionType(nextType);
    if (nextType === "true_false") {
      const tfOptions: QuestionOption[] = [
        { id: "opt-true", text: "True" },
        { id: "opt-false", text: "False" },
      ];
      setOptions(tfOptions);
      setCorrectOptionId("opt-true");
    } else if (options.length < 2 || options[0]?.id === "opt-true") {
      const defaults = createDefaultOptions();
      setOptions(defaults);
      setCorrectOptionId(defaults[0]?.id ?? "opt-a");
    }
  }

  function handleAddOptionSlot() {
    if (options.length >= 6) return;
    const nextLetter = String.fromCharCode(97 + options.length);
    const candidateId = `opt-${nextLetter}-${Date.now().toString(36).slice(-3)}`;
    setOptions((prev) => [...prev, { id: candidateId, text: "" }]);
  }

  function handleRemoveOptionSlot(optionId: string) {
    if (options.length <= 2) return;
    const nextOptions = options.filter((opt) => opt.id !== optionId);
    setOptions(nextOptions);
    if (correctOptionId === optionId && nextOptions[0]) {
      setCorrectOptionId(nextOptions[0].id);
    }
  }

  function handleOptionTextChange(optionId: string, nextText: string) {
    setOptions((prev) =>
      prev.map((opt) => (opt.id === optionId ? { ...opt, text: nextText } : opt))
    );
  }

  function startEditingQuestion(question: QuizQuestionRecord) {
    setAuthorMode("single");
    setEditingQuestionId(question.id);
    setQuestionType(question.questionType);
    setQuestionText(question.questionText);
    setOptions(
      question.options.length >= 2
        ? question.options.map((opt) => ({ id: opt.id, text: opt.text }))
        : createDefaultOptions()
    );
    setCorrectOptionId(question.correctOptionId);
    setTimeLimitSeconds(question.timeLimitSeconds);
    setPoints(question.points);
    setExplanation(question.explanation ?? "");
    setErrorMessage(null);
    setSuccessMessage(null);
  }

  async function handleSaveQuizSettings(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setIsSubmittingQuiz(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const result = await updateQuizAction(quiz.id, {
        title,
        category: category || null,
        classroomId: classroomId || null,
        description: description || null,
        isPublished: quiz.isPublished,
        shuffleQuestions,
        shuffleOptions,
        defaultTimeLimitSeconds,
        defaultPoints,
      });

      if (!result.success) {
        setErrorMessage(result.error.message);
        return;
      }

      setQuiz((prev) => ({
        ...prev,
        ...result.data,
        questions: prev.questions,
      }));
      setSuccessMessage("Quiz details and settings saved.");
      router.refresh();
    } catch {
      setErrorMessage("Failed to update quiz settings.");
    } finally {
      setIsSubmittingQuiz(false);
    }
  }

  async function handleTogglePublishStatus() {
    setIsSubmittingQuiz(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const nextStatus = !quiz.isPublished;
      const result = await setQuizPublishStatusAction(quiz.id, nextStatus);
      if (!result.success) {
        setErrorMessage(result.error.message);
        return;
      }

      setQuiz((prev) => ({
        ...prev,
        isPublished: result.data.isPublished,
      }));
      setSuccessMessage(
        result.data.isPublished
          ? "Quiz published and ready for classroom sessions."
          : "Quiz reverted to Draft status."
      );
      router.refresh();
    } catch {
      setErrorMessage("Failed to update publication state.");
    } finally {
      setIsSubmittingQuiz(false);
    }
  }

  async function handleDeleteQuiz() {
    setIsSubmittingQuiz(true);
    setErrorMessage(null);

    try {
      const result = await deleteQuizAction(quiz.id);
      if (!result.success) {
        setErrorMessage(result.error.message);
        setIsSubmittingQuiz(false);
        return;
      }

      router.push("/dashboard/quizzes");
      router.refresh();
    } catch {
      setErrorMessage("Failed to delete quiz.");
      setIsSubmittingQuiz(false);
    }
  }

  async function handleSubmitQuestion(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setIsSubmittingQuestion(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      if (editingQuestionId) {
        const result = await updateQuizQuestionAction(
          quiz.id,
          editingQuestionId,
          {
            questionType,
            questionText,
            options,
            correctOptionId,
            timeLimitSeconds,
            points,
            explanation: explanation || null,
          }
        );

        if (!result.success) {
          setErrorMessage(result.error.message);
          return;
        }

        setQuiz((prev) => {
          const updatedQuestions = prev.questions.map((q) =>
            q.id === editingQuestionId ? result.data : q
          );
          return {
            ...prev,
            questions: updatedQuestions,
            questionCount: updatedQuestions.length,
            totalPoints: updatedQuestions.reduce((s, q) => s + q.points, 0),
          };
        });
        resetQuestionBuilder();
        setSuccessMessage("Question updated.");
        router.refresh();
      } else {
        const result = await addQuizQuestionAction(quiz.id, {
          questionType,
          questionText,
          options,
          correctOptionId,
          timeLimitSeconds,
          points,
          explanation: explanation || null,
        });

        if (!result.success) {
          setErrorMessage(result.error.message);
          return;
        }

        setQuiz((prev) => {
          const updatedQuestions = [...prev.questions, result.data];
          return {
            ...prev,
            questions: updatedQuestions,
            questionCount: updatedQuestions.length,
            totalPoints: updatedQuestions.reduce((s, q) => s + q.points, 0),
          };
        });
        resetQuestionBuilder();
        setSuccessMessage("Question added to quiz.");
        router.refresh();
      }
    } catch {
      setErrorMessage("Failed to save question.");
    } finally {
      setIsSubmittingQuestion(false);
    }
  }

  async function handleDeleteQuestion(questionId: string) {
    setIsSubmittingQuestion(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const result = await deleteQuizQuestionAction(quiz.id, questionId);
      if (!result.success) {
        setErrorMessage(result.error.message);
        return;
      }

      setQuiz((prev) => {
        const remaining = prev.questions
          .filter((q) => q.id !== questionId)
          .map((q, idx) => ({ ...q, orderIndex: idx }));
        return {
          ...prev,
          isPublished: remaining.length === 0 ? false : prev.isPublished,
          questions: remaining,
          questionCount: remaining.length,
          totalPoints: remaining.reduce((s, q) => s + q.points, 0),
        };
      });

      if (editingQuestionId === questionId) {
        resetQuestionBuilder();
      }
      setSuccessMessage("Question removed from quiz.");
      router.refresh();
    } catch {
      setErrorMessage("Failed to delete question.");
    } finally {
      setIsSubmittingQuestion(false);
    }
  }

  async function handleBulkImportSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setIsSubmittingQuestion(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const result = await bulkAddQuizQuestionsAction(quiz.id, {
        rawText: bulkRawText,
        defaultTimeLimitSeconds,
        defaultPoints,
      });

      if (!result.success) {
        setErrorMessage(result.error.message);
        return;
      }

      setQuiz((prev) => {
        const updatedQuestions = [...prev.questions, ...result.data];
        return {
          ...prev,
          questions: updatedQuestions,
          questionCount: updatedQuestions.length,
          totalPoints: updatedQuestions.reduce((s, q) => s + q.points, 0),
        };
      });
      setBulkRawText("");
      setSuccessMessage(
        `Successfully imported ${result.data.length} ${result.data.length === 1 ? "question" : "questions"} into "${quiz.title}".`
      );
      router.refresh();
    } catch {
      setErrorMessage("Failed to import questions.");
    } finally {
      setIsSubmittingQuestion(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200/90 bg-white p-4 shadow-2xs sm:px-6">
        <div className="flex flex-wrap items-center gap-3">
          <Button asChild variant="outline" size="sm">
            <Link href="/dashboard/quizzes">
              <ArrowLeft className="h-4 w-4" />
              All Quizzes
            </Link>
          </Button>

          <Badge variant={quiz.isPublished ? "success" : "secondary"}>
            {quiz.isPublished ? "Published" : "Draft Mode"}
          </Badge>

          <span className="text-xs font-medium text-slate-600">
            {quiz.questions.length}{" "}
            {quiz.questions.length === 1 ? "question" : "questions"} •{" "}
            {quiz.totalPoints} total points
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href={`/dashboard/quizzes/${quiz.id}/preview`}>
              <Eye className="h-4 w-4" />
              Preview Quiz
            </Link>
          </Button>

          <Button
            type="button"
            variant={quiz.isPublished ? "outline" : "indigo"}
            size="sm"
            onClick={handleTogglePublishStatus}
            disabled={isSubmittingQuiz}
          >
            {quiz.isPublished ? "Unpublish (Draft)" : "Publish Quiz"}
          </Button>
        </div>
      </div>

      {/* Feedback Alerts */}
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

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Column: Quiz Metadata & Settings */}
        <div className="space-y-6 lg:col-span-4">
          <Card>
            <CardHeader>
              <CardTitle>Quiz Settings</CardTitle>
              <CardDescription>
                Configure title, classroom cohort, and timing defaults.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <form onSubmit={handleSaveQuizSettings} className="space-y-3.5">
                <div className="space-y-1">
                  <Label htmlFor="edit-quiz-title">Quiz Title *</Label>
                  <Input
                    id="edit-quiz-title"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    disabled={isSubmittingQuiz}
                    required
                  />
                </div>

                <div className="space-y-1">
                  <Label htmlFor="edit-quiz-category">Category / Topic</Label>
                  <Input
                    id="edit-quiz-category"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    disabled={isSubmittingQuiz}
                  />
                </div>

                <div className="space-y-1">
                  <Label htmlFor="edit-quiz-classroom">Classroom</Label>
                  <select
                    id="edit-quiz-classroom"
                    value={classroomId}
                    onChange={(e) => setClassroomId(e.target.value)}
                    disabled={isSubmittingQuiz}
                    className="flex h-10 w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 shadow-2xs"
                  >
                    <option value="">Unassigned (General Library)</option>
                    {classrooms.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.joinCode})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label htmlFor="edit-default-time">Default Time (s)</Label>
                    <Input
                      id="edit-default-time"
                      type="number"
                      min={5}
                      max={600}
                      value={defaultTimeLimitSeconds}
                      onChange={(e) =>
                        setDefaultTimeLimitSeconds(Number(e.target.value))
                      }
                      disabled={isSubmittingQuiz}
                    />
                  </div>

                  <div className="space-y-1">
                    <Label htmlFor="edit-default-points">Default Points</Label>
                    <Input
                      id="edit-default-points"
                      type="number"
                      min={100}
                      max={10000}
                      step={50}
                      value={defaultPoints}
                      onChange={(e) =>
                        setDefaultPoints(Number(e.target.value))
                      }
                      disabled={isSubmittingQuiz}
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <Label htmlFor="edit-quiz-desc">Description</Label>
                  <textarea
                    id="edit-quiz-desc"
                    rows={3}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    disabled={isSubmittingQuiz}
                    className="flex w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                  />
                </div>

                <div className="space-y-2 pt-1">
                  <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                    <input
                      type="checkbox"
                      checked={shuffleQuestions}
                      onChange={(e) => setShuffleQuestions(e.target.checked)}
                      disabled={isSubmittingQuiz}
                      className="h-4 w-4 rounded border-slate-300 text-indigo-900"
                    />
                    Shuffle questions
                  </label>

                  <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                    <input
                      type="checkbox"
                      checked={shuffleOptions}
                      onChange={(e) => setShuffleOptions(e.target.checked)}
                      disabled={isSubmittingQuiz}
                      className="h-4 w-4 rounded border-slate-300 text-indigo-900"
                    />
                    Shuffle options
                  </label>
                </div>

                <Button
                  type="submit"
                  variant="default"
                  className="w-full"
                  disabled={isSubmittingQuiz}
                >
                  {isSubmittingQuiz ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Saving...
                    </>
                  ) : (
                    "Save Quiz Settings"
                  )}
                </Button>
              </form>

              <div className="border-t border-slate-200 pt-4">
                {!confirmDeleteQuiz ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="w-full border-red-200 text-red-700 hover:bg-red-50"
                    onClick={() => setConfirmDeleteQuiz(true)}
                    disabled={isSubmittingQuiz}
                  >
                    <Trash2 className="h-4 w-4" />
                    Delete Quiz
                  </Button>
                ) : (
                  <div className="space-y-2 rounded-lg border border-red-200 bg-red-50/80 p-3 text-xs text-red-900">
                    <p className="font-semibold">
                      Permanently delete this quiz and all{" "}
                      {quiz.questions.length} questions?
                    </p>
                    <div className="flex gap-2 pt-1">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="flex-1"
                        onClick={() => setConfirmDeleteQuiz(false)}
                        disabled={isSubmittingQuiz}
                      >
                        Cancel
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        className="flex-1 bg-red-700 text-white hover:bg-red-800"
                        onClick={handleDeleteQuiz}
                        disabled={isSubmittingQuiz}
                      >
                        Delete
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Right Column: MCQ Question Authoring & Question Bank */}
        <div className="space-y-6 lg:col-span-8">
          {/* Question Builder / Bulk Import Card */}
          <Card className="border-indigo-200/80">
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Badge variant="indigo">
                    {authorMode === "bulk"
                      ? "Bulk Text Import"
                      : editingQuestionId
                        ? "Editing Question"
                        : `Question #${quiz.questions.length + 1}`}
                  </Badge>
                  {editingQuestionId && authorMode === "single" && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={resetQuestionBuilder}
                    >
                      Cancel Edit
                    </Button>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant={authorMode === "single" ? "default" : "outline"}
                    onClick={() => setAuthorMode("single")}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Single Question
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={authorMode === "bulk" ? "indigo" : "outline"}
                    onClick={() => {
                      setAuthorMode("bulk");
                      setErrorMessage(null);
                    }}
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                    Bulk Import (Paste Text)
                  </Button>
                </div>
              </div>
              <CardTitle className="pt-2">
                {authorMode === "bulk"
                  ? "Bulk Import Multiple-Choice Questions"
                  : editingQuestionId
                    ? "Update Multiple-Choice Question"
                    : "Add Multiple-Choice Question"}
              </CardTitle>
              <CardDescription>
                {authorMode === "bulk" ? (
                  <>
                    Paste formatted questions using{" "}
                    <code>Q1. ... A. ... B. ... C. ... D. ... ANSWER: B</code>{" "}
                    and optional <code>EXPLANATION: ...</code> lines to import
                    multiple questions at once.
                  </>
                ) : (
                  <>
                    Add multiple answer options and select the radio button next
                    to <strong>exactly one</strong> correct answer.
                  </>
                )}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {authorMode === "bulk" ? (
                <form onSubmit={handleBulkImportSubmit} className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label htmlFor="bulk-questions-textarea">
                      Paste Formatted Questions *
                    </Label>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setBulkRawText(SAMPLE_BULK_QUESTIONS_TEXT)}
                      disabled={isSubmittingQuestion}
                    >
                      Insert Sample Format (3 Questions)
                    </Button>
                  </div>

                  <textarea
                    id="bulk-questions-textarea"
                    rows={12}
                    placeholder={SAMPLE_BULK_QUESTIONS_TEXT}
                    value={bulkRawText}
                    onChange={(e) => setBulkRawText(e.target.value)}
                    disabled={isSubmittingQuestion}
                    required
                    className="flex w-full rounded-md border border-slate-200 bg-white px-3 py-2 font-mono text-xs leading-relaxed text-slate-900 shadow-2xs focus-visible:border-indigo-700 focus-visible:outline-none"
                  />

                  {bulkParsePreview && (
                    <div
                      className={`rounded-lg border p-3 text-xs ${
                        bulkParsePreview.success
                          ? "border-emerald-200 bg-emerald-50/70 text-emerald-950"
                          : "border-amber-200 bg-amber-50/80 text-amber-950"
                      }`}
                    >
                      {bulkParsePreview.success ? (
                        <div className="flex items-center justify-between">
                          <span className="font-semibold">
                            Ready to import {bulkParsePreview.data.length}{" "}
                            validated{" "}
                            {bulkParsePreview.data.length === 1
                              ? "question"
                              : "questions"}{" "}
                            ({defaultTimeLimitSeconds}s timer, {defaultPoints}{" "}
                            pts each).
                          </span>
                          <Badge variant="success">Valid Format</Badge>
                        </div>
                      ) : (
                        <span>
                          <strong>Format Check:</strong>{" "}
                          {bulkParsePreview.error.message}
                        </span>
                      )}
                    </div>
                  )}

                  <div className="flex justify-end gap-2 pt-1">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setBulkRawText("")}
                      disabled={isSubmittingQuestion || !bulkRawText}
                    >
                      Clear
                    </Button>
                    <Button
                      type="submit"
                      variant="indigo"
                      disabled={
                        isSubmittingQuestion ||
                        !bulkParsePreview ||
                        !bulkParsePreview.success
                      }
                    >
                      {isSubmittingQuestion ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          Importing Questions...
                        </>
                      ) : (
                        <>
                          <Plus className="h-4 w-4" />
                          Import & Save Questions
                        </>
                      )}
                    </Button>
                  </div>
                </form>
              ) : (
              <form onSubmit={handleSubmitQuestion} className="space-y-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="question-type">Question Format</Label>
                    <select
                      id="question-type"
                      value={questionType}
                      onChange={(e) =>
                        handleQuestionTypeChange(e.target.value as QuestionType)
                      }
                      disabled={isSubmittingQuestion}
                      className="flex h-10 w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 shadow-2xs"
                    >
                      <option value="multiple_choice">
                        Multiple Choice (Single Correct)
                      </option>
                      <option value="true_false">True / False</option>
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="question-duration">
                      Duration (Seconds) *
                    </Label>
                    <Input
                      id="question-duration"
                      type="number"
                      min={5}
                      max={600}
                      value={timeLimitSeconds}
                      onChange={(e) =>
                        setTimeLimitSeconds(Number(e.target.value))
                      }
                      disabled={isSubmittingQuestion}
                      required
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="question-points">Points *</Label>
                    <Input
                      id="question-points"
                      type="number"
                      min={0}
                      max={10000}
                      step={50}
                      value={points}
                      onChange={(e) => setPoints(Number(e.target.value))}
                      disabled={isSubmittingQuestion}
                      required
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="question-prompt">Question Prompt *</Label>
                  <textarea
                    id="question-prompt"
                    rows={2}
                    placeholder="Enter the question prompt clearly..."
                    value={questionText}
                    onChange={(e) => setQuestionText(e.target.value)}
                    disabled={isSubmittingQuestion}
                    required
                    className="flex w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 shadow-2xs"
                  />
                </div>

                {/* Multiple Answer Options with Single Correct Radio Selection */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <Label>
                      Answer Options (Select radio button for the 1 correct
                      answer) *
                    </Label>
                    {questionType === "multiple_choice" &&
                      options.length < 6 && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={handleAddOptionSlot}
                          disabled={isSubmittingQuestion}
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Add Option ({options.length}/6)
                        </Button>
                      )}
                  </div>

                  <div className="space-y-2">
                    {options.map((opt, idx) => {
                      const isCorrect = correctOptionId === opt.id;
                      const letter = String.fromCharCode(65 + idx);

                      return (
                        <div
                          key={opt.id}
                          className={`flex items-center gap-3 rounded-lg border p-2.5 transition-colors ${
                            isCorrect
                              ? "border-emerald-400 bg-emerald-50/50"
                              : "border-slate-200 bg-white"
                          }`}
                        >
                          <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-800">
                            <input
                              type="radio"
                              name="correctOptionId"
                              value={opt.id}
                              checked={isCorrect}
                              onChange={() => setCorrectOptionId(opt.id)}
                              disabled={isSubmittingQuestion}
                              className="h-4 w-4 border-slate-300 text-emerald-600 focus:ring-emerald-600"
                            />
                            <span
                              className={`inline-flex h-6 w-6 items-center justify-center rounded-md text-xs font-bold ${
                                isCorrect
                                  ? "bg-emerald-700 text-white"
                                  : "bg-slate-100 text-slate-700"
                              }`}
                            >
                              {letter}
                            </span>
                          </label>

                          <Input
                            placeholder={`Option ${letter} text...`}
                            value={opt.text}
                            onChange={(e) =>
                              handleOptionTextChange(opt.id, e.target.value)
                            }
                            disabled={
                              isSubmittingQuestion ||
                              questionType === "true_false"
                            }
                            required
                            className="flex-1"
                          />

                          {isCorrect && (
                            <Badge variant="success" className="shrink-0">
                              Correct
                            </Badge>
                          )}

                          {questionType === "multiple_choice" &&
                            options.length > 2 && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="text-slate-500 hover:text-red-700"
                                onClick={() => handleRemoveOptionSlot(opt.id)}
                                disabled={isSubmittingQuestion}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="question-explanation">
                    Answer Explanation (Optional — Never shown to students
                    before grading)
                  </Label>
                  <Input
                    id="question-explanation"
                    placeholder="Explain why the correct answer is right..."
                    value={explanation}
                    onChange={(e) => setExplanation(e.target.value)}
                    disabled={isSubmittingQuestion}
                  />
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  {editingQuestionId && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={resetQuestionBuilder}
                      disabled={isSubmittingQuestion}
                    >
                      Cancel
                    </Button>
                  )}
                  <Button
                    type="submit"
                    variant="indigo"
                    disabled={isSubmittingQuestion}
                  >
                    {isSubmittingQuestion ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Saving Question...
                      </>
                    ) : editingQuestionId ? (
                      "Save Question Changes"
                    ) : (
                      <>
                        <Plus className="h-4 w-4" />
                        Save Question to Quiz
                      </>
                    )}
                  </Button>
                </div>
              </form>
              )}
            </CardContent>
          </Card>

          {/* Saved Questions List */}
          <Card>
            <CardHeader>
              <CardTitle>
                Saved Questions ({quiz.questions.length})
              </CardTitle>
              <CardDescription>
                Review, edit, or remove questions in this quiz. Correct answers
                are strictly protected by server-side RLS.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {quiz.questions.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50/60 p-8 text-center">
                  <HelpCircle className="mx-auto h-8 w-8 text-slate-400" />
                  <p className="mt-2 text-sm font-semibold text-slate-800">
                    No questions added to this quiz yet
                  </p>
                  <p className="mt-1 text-xs text-slate-600">
                    Use the question builder above to add your first
                    multiple-choice question.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  {quiz.questions.map((question, idx) => (
                    <div
                      key={question.id}
                      className="rounded-xl border border-slate-200 p-4 transition-colors hover:border-slate-300"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant="indigo">Q{idx + 1}</Badge>
                          <Badge variant="outline">
                            {question.questionType === "true_false"
                              ? "True / False"
                              : "Multiple Choice"}
                          </Badge>
                          <span className="inline-flex items-center gap-1 text-xs text-slate-600">
                            <Clock className="h-3.5 w-3.5" />
                            {question.timeLimitSeconds}s
                          </span>
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-800">
                            <Sparkles className="h-3.5 w-3.5" />
                            {question.points} pts
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => startEditingQuestion(question)}
                            disabled={isSubmittingQuestion}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                            Edit
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="text-red-700 hover:bg-red-50 hover:text-red-800"
                            onClick={() => handleDeleteQuestion(question.id)}
                            disabled={isSubmittingQuestion}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>

                      <p className="mt-3 text-sm font-semibold text-slate-900">
                        {question.questionText}
                      </p>

                      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {question.options.map((opt, optIdx) => {
                          const isCorrect =
                            opt.id === question.correctOptionId;
                          const letter = String.fromCharCode(65 + optIdx);

                          return (
                            <div
                              key={opt.id}
                              className={`flex items-center justify-between rounded-md border px-3 py-2 text-xs ${
                                isCorrect
                                  ? "border-emerald-300 bg-emerald-50 font-semibold text-emerald-950"
                                  : "border-slate-200 bg-slate-50/50 text-slate-700"
                              }`}
                            >
                              <span>
                                <strong>{letter}.</strong> {opt.text}
                              </span>
                              {isCorrect && (
                                <Badge variant="success">Correct</Badge>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      {question.explanation && (
                        <p className="mt-3 rounded-md bg-slate-100/80 px-3 py-2 text-xs text-slate-600">
                          <strong>Explanation:</strong> {question.explanation}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

