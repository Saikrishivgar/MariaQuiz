"use client";

import * as React from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock,
  Eye,
  Pencil,
  ShieldCheck,
  Sparkles,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { QuizPreviewRecord } from "@/types";

export interface QuizPreviewViewProps {
  readonly preview: QuizPreviewRecord;
}

export function QuizPreviewView({ preview }: QuizPreviewViewProps) {
  const { quiz, teacherQuestions, sanitizedStudentQuestions } = preview;
  const [viewMode, setViewMode] = React.useState<"student" | "teacher">(
    "student"
  );
  const [activeIndex, setActiveIndex] = React.useState(0);
  const [selectedOptions, setSelectedOptions] = React.useState<
    Record<string, string>
  >({});

  const totalQuestions = sanitizedStudentQuestions.length;
  const activeSanitized = sanitizedStudentQuestions[activeIndex] ?? null;
  const activeTeacher = teacherQuestions[activeIndex] ?? null;

  return (
    <div className="space-y-6">
      {/* Top Navigation & Mode Switcher */}
      <div className="flex flex-col justify-between gap-4 rounded-xl border border-slate-200/90 bg-white p-4 shadow-2xs sm:flex-row sm:items-center sm:px-6">
        <div className="flex flex-wrap items-center gap-3">
          <Button asChild variant="outline" size="sm">
            <Link href={`/dashboard/quizzes/${quiz.id}`}>
              <ArrowLeft className="h-4 w-4" />
              Back to Quiz Editor
            </Link>
          </Button>
          <Badge variant={quiz.isPublished ? "success" : "secondary"}>
            {quiz.isPublished ? "Published" : "Draft Preview"}
          </Badge>
          <span className="text-sm font-semibold text-slate-900">
            {quiz.title}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant={viewMode === "student" ? "indigo" : "outline"}
            onClick={() => setViewMode("student")}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            Student View (Sanitized)
          </Button>
          <Button
            type="button"
            size="sm"
            variant={viewMode === "teacher" ? "indigo" : "outline"}
            onClick={() => setViewMode("teacher")}
          >
            <Eye className="h-3.5 w-3.5" />
            Teacher Answer Key
          </Button>
        </div>
      </div>

      {/* Security Banner */}
      <div className="flex items-center justify-between rounded-lg border border-indigo-200/80 bg-indigo-50/60 px-4 py-3 text-xs text-indigo-950">
        <span>
          {viewMode === "student"
            ? "Student View Active: Correct answers and explanations are stripped on the server via sanitizeQuestionForStudent()."
            : "Teacher Answer Key Active: Correct options and explanations are visible only to you as the quiz owner."}
        </span>
        <Badge variant="indigo">
          {totalQuestions} {totalQuestions === 1 ? "Question" : "Questions"} •{" "}
          {quiz.totalPoints} pts
        </Badge>
      </div>

      {totalQuestions === 0 || !activeSanitized || !activeTeacher ? (
        <Card className="border-dashed border-slate-300 bg-slate-50/50">
          <CardContent className="flex flex-col items-center justify-center py-12 text-center">
            <p className="text-base font-semibold text-slate-900">
              This quiz has no questions to preview yet
            </p>
            <p className="mt-1 text-xs text-slate-600">
              Add at least one multiple-choice question in the editor to test
              the interactive preview.
            </p>
            <Button asChild variant="indigo" size="sm" className="mt-4">
              <Link href={`/dashboard/quizzes/${quiz.id}`}>
                <Pencil className="h-4 w-4" />
                Add Questions
              </Link>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader className="border-b border-slate-100 pb-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Badge variant="indigo">
                  Question {activeIndex + 1} of {totalQuestions}
                </Badge>
                <Badge variant="outline">
                  {activeSanitized.question_type === "true_false"
                    ? "True / False"
                    : "Multiple Choice"}
                </Badge>
              </div>

              <div className="flex items-center gap-4 text-xs font-medium text-slate-700">
                <span className="inline-flex items-center gap-1">
                  <Clock className="h-3.5 w-3.5 text-indigo-900" />
                  {activeSanitized.time_limit_seconds}s timer
                </span>
                <span className="inline-flex items-center gap-1 text-amber-800">
                  <Sparkles className="h-3.5 w-3.5" />
                  {activeSanitized.points} points
                </span>
              </div>
            </div>

            <CardTitle className="pt-4 text-xl leading-relaxed">
              {activeSanitized.question_text}
            </CardTitle>
            <CardDescription>
              Click an option below to simulate selecting an answer.
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-6 pt-6">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {activeSanitized.options.map((opt, idx) => {
                const letter = String.fromCharCode(65 + idx);
                const chosenId =
                  selectedOptions[activeSanitized.question_id] ?? null;
                const isSelected = chosenId === opt.id;
                const isCorrectInTeacherMode =
                  viewMode === "teacher" &&
                  opt.id === activeTeacher.correctOptionId;

                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() =>
                      setSelectedOptions((prev) => ({
                        ...prev,
                        [activeSanitized.question_id]: opt.id,
                      }))
                    }
                    className={`flex items-center justify-between rounded-xl border p-4 text-left text-sm transition-all ${
                      isCorrectInTeacherMode
                        ? "border-emerald-500 bg-emerald-50/90 font-semibold text-emerald-950"
                        : isSelected
                          ? "border-indigo-700 bg-indigo-50/90 font-semibold text-indigo-950 ring-2 ring-indigo-800/20"
                          : "border-slate-200 bg-white text-slate-800 hover:border-slate-300 hover:bg-slate-50"
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <span
                        className={`inline-flex h-7 w-7 items-center justify-center rounded-md text-xs font-bold ${
                          isCorrectInTeacherMode
                            ? "bg-emerald-700 text-white"
                            : isSelected
                              ? "bg-indigo-900 text-white"
                              : "bg-slate-100 text-slate-700"
                        }`}
                      >
                        {letter}
                      </span>
                      <span>{opt.text}</span>
                    </div>

                    {isCorrectInTeacherMode && (
                      <Badge variant="success">
                        <CheckCircle2 className="h-3 w-3" />
                        Correct Answer
                      </Badge>
                    )}
                    {!isCorrectInTeacherMode && isSelected && (
                      <Badge variant="indigo">Selected</Badge>
                    )}
                  </button>
                );
              })}
            </div>

            {viewMode === "teacher" && activeTeacher.explanation && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-4 text-xs text-emerald-950">
                <p className="font-semibold">Educator Explanation:</p>
                <p className="mt-1">{activeTeacher.explanation}</p>
              </div>
            )}

            {/* Question Stepper Footer */}
            <div className="flex items-center justify-between border-t border-slate-100 pt-4">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setActiveIndex((i) => Math.max(0, i - 1))}
                disabled={activeIndex === 0}
              >
                <ArrowLeft className="h-4 w-4" />
                Previous Question
              </Button>

              <div className="flex items-center gap-1.5">
                {sanitizedStudentQuestions.map((q, idx) => (
                  <button
                    key={q.question_id}
                    type="button"
                    onClick={() => setActiveIndex(idx)}
                    className={`h-7 w-7 rounded-md text-xs font-semibold transition-colors ${
                      idx === activeIndex
                        ? "bg-indigo-900 text-white"
                        : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                    }`}
                  >
                    {idx + 1}
                  </button>
                ))}
              </div>

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setActiveIndex((i) => Math.min(totalQuestions - 1, i + 1))
                }
                disabled={activeIndex >= totalQuestions - 1}
              >
                Next Question
                <ArrowRight className="h-4 w-4" />
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

