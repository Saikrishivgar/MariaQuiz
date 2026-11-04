"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  FileCheck2,
  Gamepad2,
  Play,
  PlusCircle,
  Presentation,
  Radio,
  Sparkles,
  Zap,
} from "lucide-react";

import { createGameSessionAction } from "@/app/actions/game-session.actions";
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
import type {
  GameSessionRecord,
  QuizSummaryRecord,
  SessionType,
} from "@/types";

interface TeacherSessionsHubProps {
  readonly publishedQuizzes: readonly QuizSummaryRecord[];
  readonly initialSessions: readonly GameSessionRecord[];
  readonly defaultQuizId?: string;
  readonly initialErrorMessage?: string | null;
}

export function TeacherSessionsHub({
  publishedQuizzes,
  initialSessions,
  defaultQuizId,
  initialErrorMessage = null,
}: TeacherSessionsHubProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [selectedQuizId, setSelectedQuizId] = useState<string>(
    defaultQuizId && publishedQuizzes.some((q) => q.id === defaultQuizId)
      ? defaultQuizId
      : (publishedQuizzes[0]?.id ?? "")
  );
  const [sessionType, setSessionType] =
    useState<SessionType>("live_competition");
  const [overrideTimerEnabled, setOverrideTimerEnabled] = useState(false);
  const [questionTimerSeconds, setQuestionTimerSeconds] = useState(20);
  const [speedBonusEnabled, setSpeedBonusEnabled] = useState(true);
  const [examDurationMinutes, setExamDurationMinutes] = useState(30);
  const [allowLateJoin, setAllowLateJoin] = useState(true);

  const [errorMessage, setErrorMessage] = useState<string | null>(
    initialErrorMessage
  );

  function handleSelectMode(nextMode: SessionType) {
    setSessionType(nextMode);
    if (nextMode === "live_competition") {
      setSpeedBonusEnabled(true);
    } else {
      setSpeedBonusEnabled(false);
    }
  }

  function handleCreateSession(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);

    if (!selectedQuizId) {
      setErrorMessage("Please select a published quiz to host.");
      return;
    }

    startTransition(async () => {
      const result = await createGameSessionAction({
        quizId: selectedQuizId,
        sessionType,
        questionTimeLimitOverrideSeconds:
          sessionType === "live_competition" && overrideTimerEnabled
            ? Number(questionTimerSeconds)
            : null,
        speedBonusEnabled:
          sessionType === "live_competition" ? speedBonusEnabled : false,
        examDurationSeconds:
          sessionType === "exam" ? Number(examDurationMinutes) * 60 : 1800,
        allowLateJoin,
      });

      if (!result.success) {
        setErrorMessage(result.error.message);
        return;
      }

      router.push(`/dashboard/sessions/${result.data.id}`);
    });
  }

  const activeSessions = initialSessions.filter(
    (s) => s.status !== "completed"
  );
  const completedSessions = initialSessions.filter(
    (s) => s.status === "completed"
  );

  return (
    <div className="space-y-8">
      {/* Create / Host New Session Card */}
      <Card className="border-indigo-200/80 shadow-xs">
        <CardHeader className="border-b border-slate-100 bg-gradient-to-r from-indigo-950/3 via-white to-amber-500/5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2 text-lg text-slate-900">
                <Radio className="h-5 w-5 text-indigo-900" />
                Launch Live Competition or Exam Session
              </CardTitle>
              <CardDescription>
                Select a published quiz, choose your gameplay mode, and generate
                a unique 6-digit Game PIN for your students.
              </CardDescription>
            </div>
            <Badge variant="default">Supabase Realtime Sync</Badge>
          </div>
        </CardHeader>

        <CardContent className="pt-6">
          {publishedQuizzes.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-8 text-center">
              <Sparkles className="mx-auto h-8 w-8 text-amber-600" />
              <h3 className="mt-3 text-base font-semibold text-slate-900">
                No Published Quizzes Available Yet
              </h3>
              <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-slate-600">
                To launch a live multiplayer competition or timed examination,
                first create a quiz, add at least one multiple-choice question,
                and publish it.
              </p>
              <div className="mt-4">
                <Link href="/dashboard/quizzes">
                  <Button size="sm" className="gap-1.5">
                    <PlusCircle className="h-4 w-4" />
                    Go to Quizzes & Publish
                  </Button>
                </Link>
              </div>
            </div>
          ) : (
            <form onSubmit={handleCreateSession} className="space-y-6">
              {errorMessage ? (
                <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800">
                  {errorMessage}
                </div>
              ) : null}

              {/* Step 1: Select Published Quiz */}
              <div className="space-y-2">
                <label
                  htmlFor="select-published-quiz"
                  className="block text-xs font-semibold uppercase tracking-wider text-slate-600"
                >
                  1. Select Published Quiz
                </label>
                <select
                  id="select-published-quiz"
                  value={selectedQuizId}
                  onChange={(e) => setSelectedQuizId(e.target.value)}
                  className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-900 shadow-2xs focus:border-indigo-900 focus:outline-none"
                >
                  {publishedQuizzes.map((quiz) => (
                    <option key={quiz.id} value={quiz.id}>
                      {quiz.title} ({quiz.questionCount} questions •{" "}
                      {quiz.classroomName ?? "General"})
                    </option>
                  ))}
                </select>
              </div>

              {/* Step 2: Choose Quiz Mode */}
              <div className="space-y-2">
                <span className="block text-xs font-semibold uppercase tracking-wider text-slate-600">
                  2. Select Session Mode
                </span>
                <div className="grid gap-4 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => handleSelectMode("live_competition")}
                    className={`flex flex-col items-start rounded-xl border p-4 text-left transition-all ${
                      sessionType === "live_competition"
                        ? "border-indigo-900 bg-indigo-950/4 ring-2 ring-indigo-900/20"
                        : "border-slate-200 bg-white hover:border-slate-300"
                    }`}
                  >
                    <div className="flex w-full items-center justify-between">
                      <span className="inline-flex items-center gap-2 text-sm font-bold text-slate-900">
                        <Gamepad2 className="h-4 w-4 text-indigo-900" />
                        Mode A: Live Competition
                      </span>
                      {sessionType === "live_competition" ? (
                        <Badge variant="default">Selected</Badge>
                      ) : null}
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                      Kahoot-style classroom competition. Questions appear on the
                      projector, students answer on their phones with a live
                      countdown timer, speed bonus points, answer stats, and
                      question-by-question leaderboards.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleSelectMode("exam")}
                    className={`flex flex-col items-start rounded-xl border p-4 text-left transition-all ${
                      sessionType === "exam"
                        ? "border-indigo-900 bg-indigo-950/4 ring-2 ring-indigo-900/20"
                        : "border-slate-200 bg-white hover:border-slate-300"
                    }`}
                  >
                    <div className="flex w-full items-center justify-between">
                      <span className="inline-flex items-center gap-2 text-sm font-bold text-slate-900">
                        <FileCheck2 className="h-4 w-4 text-amber-600" />
                        Mode B: Exam Mode
                      </span>
                      {sessionType === "exam" ? (
                        <Badge variant="indigo">Selected</Badge>
                      ) : null}
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                      Self-paced timed examination. Students navigate freely
                      across all questions, change answers before submitting,
                      submit early or auto-submit on timer expiration, and
                      receive immediate server-graded results.
                    </p>
                  </button>
                </div>
              </div>

              {/* Step 3: Session Configuration */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-700">
                  3. Session Configuration
                </h4>

                {sessionType === "live_competition" ? (
                  <div className="mt-3 grid gap-4 sm:grid-cols-3">
                    <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-white p-3 text-xs">
                      <input
                        type="checkbox"
                        checked={speedBonusEnabled}
                        onChange={(e) => setSpeedBonusEnabled(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-900"
                      />
                      <div>
                        <span className="flex items-center gap-1 font-semibold text-slate-900">
                          <Zap className="h-3.5 w-3.5 text-amber-500" />
                          Speed Bonus Scoring
                        </span>
                        <p className="mt-0.5 text-slate-600">
                          Faster correct answers earn up to +50% bonus points.
                        </p>
                      </div>
                    </label>

                    <div className="rounded-lg border border-slate-200 bg-white p-3 text-xs">
                      <label className="flex items-center gap-2 font-semibold text-slate-900">
                        <input
                          type="checkbox"
                          checked={overrideTimerEnabled}
                          onChange={(e) =>
                            setOverrideTimerEnabled(e.target.checked)
                          }
                          className="h-4 w-4 rounded border-slate-300 text-indigo-900"
                        />
                        <Clock className="h-3.5 w-3.5 text-indigo-900" />
                        Override Question Timer
                      </label>
                      {overrideTimerEnabled ? (
                        <div className="mt-2 flex items-center gap-2">
                          <Input
                            type="number"
                            min={5}
                            max={300}
                            value={questionTimerSeconds}
                            onChange={(e) =>
                              setQuestionTimerSeconds(Number(e.target.value))
                            }
                            className="h-8 w-24 text-xs"
                          />
                          <span className="text-slate-600">sec / question</span>
                        </div>
                      ) : (
                        <p className="mt-1 text-slate-600">
                          Uses each question&apos;s configured timer.
                        </p>
                      )}
                    </div>

                    <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-white p-3 text-xs">
                      <input
                        type="checkbox"
                        checked={allowLateJoin}
                        onChange={(e) => setAllowLateJoin(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-900"
                      />
                      <div>
                        <span className="font-semibold text-slate-900">
                          Allow Late Joining
                        </span>
                        <p className="mt-0.5 text-slate-600">
                          Let students join with the PIN even after Question 1
                          starts.
                        </p>
                      </div>
                    </label>
                  </div>
                ) : (
                  <div className="mt-3 grid gap-4 sm:grid-cols-2">
                    <div className="rounded-lg border border-slate-200 bg-white p-3 text-xs">
                      <label
                        htmlFor="exam-duration-minutes"
                        className="flex items-center gap-1.5 font-semibold text-slate-900"
                      >
                        <Clock className="h-3.5 w-3.5 text-amber-600" />
                        Total Exam Duration (Minutes)
                      </label>
                      <div className="mt-2 flex items-center gap-2">
                        <Input
                          id="exam-duration-minutes"
                          type="number"
                          min={1}
                          max={240}
                          value={examDurationMinutes}
                          onChange={(e) =>
                            setExamDurationMinutes(Number(e.target.value))
                          }
                          className="h-8 w-28 text-xs"
                        />
                        <span className="text-slate-600">
                          minutes ({examDurationMinutes * 60} seconds)
                        </span>
                      </div>
                    </div>

                    <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-white p-3 text-xs">
                      <input
                        type="checkbox"
                        checked={allowLateJoin}
                        onChange={(e) => setAllowLateJoin(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-900"
                      />
                      <div>
                        <span className="font-semibold text-slate-900">
                          Allow Join During Active Exam
                        </span>
                        <p className="mt-0.5 text-slate-600">
                          Students can enter the PIN while the exam clock is
                          running.
                        </p>
                      </div>
                    </label>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-3">
                <Button
                  type="submit"
                  disabled={isPending || !selectedQuizId}
                  className="gap-2"
                >
                  <Play className="h-4 w-4" />
                  {isPending
                    ? "Generating 6-Digit Game PIN..."
                    : sessionType === "live_competition"
                      ? "Generate PIN & Open Live Lobby"
                      : "Generate PIN & Open Exam Session"}
                </Button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>

      {/* Active / Lobby Sessions */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-900">
            Active & Lobby Game Sessions ({activeSessions.length})
          </h2>
        </div>

        {activeSessions.length === 0 ? (
          <Card className="border-slate-200/80">
            <CardContent className="py-8 text-center text-xs text-slate-600">
              No active or lobby sessions right now. Launch a session above to
              generate a Game PIN.
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {activeSessions.map((session) => (
              <Card
                key={session.id}
                className="border-indigo-200/90 bg-white shadow-2xs"
              >
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge
                          variant={
                            session.sessionType === "live_competition"
                              ? "default"
                              : "indigo"
                          }
                        >
                          {session.sessionType === "live_competition"
                            ? "Live Competition"
                            : "Exam Mode"}
                        </Badge>
                        <Badge
                          variant={
                            session.status === "active"
                              ? "success"
                              : "secondary"
                          }
                        >
                          {session.status.toUpperCase()}
                        </Badge>
                      </div>
                      <CardTitle className="mt-2 text-base text-slate-900">
                        {session.quizTitle}
                      </CardTitle>
                    </div>

                    <div className="rounded-lg border border-indigo-200 bg-indigo-950 px-3 py-1.5 text-right text-white">
                      <span className="block text-[10px] uppercase tracking-wider text-indigo-200">
                        Game PIN
                      </span>
                      <span className="font-mono text-lg font-extrabold tracking-widest">
                        {session.gamePin}
                      </span>
                    </div>
                  </div>
                </CardHeader>

                <CardContent className="space-y-4 pt-0">
                  <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
                    <span>{session.totalQuestions} questions</span>
                    <span>•</span>
                    <span>
                      {session.sessionType === "live_competition"
                        ? `Speed Bonus: ${session.speedBonusEnabled ? "On" : "Off"}`
                        : `Duration: ${Math.round(session.examDurationSeconds / 60)}m`}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Link href={`/dashboard/sessions/${session.id}`}>
                      <Button size="sm" className="gap-1.5">
                        <Radio className="h-3.5 w-3.5" />
                        Open Host Console
                      </Button>
                    </Link>
                    <Link
                      href={`/projector/${session.id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <Button variant="outline" size="sm" className="gap-1.5">
                        <Presentation className="h-3.5 w-3.5" />
                        Projector Screen
                        <ExternalLink className="h-3 w-3" />
                      </Button>
                    </Link>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>

      {/* Completed Sessions History */}
      {completedSessions.length > 0 ? (
        <div className="space-y-4">
          <h2 className="text-base font-bold text-slate-900">
            Completed Sessions & Final Results ({completedSessions.length})
          </h2>
          <div className="grid gap-3 md:grid-cols-2">
            {completedSessions.map((session) => (
              <Card key={session.id} className="border-slate-200/80 bg-white">
                <CardContent className="flex items-center justify-between gap-4 p-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                      <span className="text-sm font-semibold text-slate-900">
                        {session.quizTitle}
                      </span>
                      <Badge variant="secondary" className="font-mono">
                        PIN {session.gamePin}
                      </Badge>
                    </div>
                    <p className="text-xs text-slate-600">
                      {session.sessionType === "live_competition"
                        ? "Live Competition"
                        : "Exam Mode"}{" "}
                      • {session.totalQuestions} questions
                    </p>
                  </div>
                  <Link href={`/dashboard/sessions/${session.id}`}>
                    <Button variant="outline" size="sm">
                      View Results
                    </Button>
                  </Link>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
